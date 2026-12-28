package app

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"andrew/internal/panelstore"
	"andrew/internal/panelsync"
	"andrew/internal/prochide"
	"andrew/internal/sshd"
)

// PanelConfig is the JSON/config synchronization service. It is deliberately
// separate from Hosts: Hosts owns the ordinary host UI, while this service is
// the explicit boundary between Panel JSON and the external OpenSSH tree.
type PanelConfig App

type PanelConfigStatus struct {
	PanelPath     string               `json:"panelPath"`
	SSHConfigPath string               `json:"sshConfigPath"`
	Revision      uint64               `json:"revision"`
	ConfigStale   bool                 `json:"configStale"`
	Drift         bool                 `json:"drift"`
	NeedsReview   bool                 `json:"needsReview"`
	Diff          panelsync.ConfigDiff `json:"diff"`
}

func (s *PanelConfig) GetStatus() (PanelConfigStatus, error) {
	a := (*App)(s)
	if a == nil || a.panelStore == nil {
		return PanelConfigStatus{}, fmt.Errorf("Panel 主机存储未初始化")
	}
	a.panelConfigMu.Lock()
	defer a.panelConfigMu.Unlock()
	diff, err := a.comparePanelConfigLocked()
	if err != nil {
		return PanelConfigStatus{}, err
	}
	configPath, err := sshConfigPath()
	if err != nil {
		return PanelConfigStatus{}, err
	}
	state := a.panelStore.Snapshot()
	return PanelConfigStatus{
		PanelPath:     a.panelStore.Path(),
		SSHConfigPath: configPath,
		Revision:      state.Revision,
		ConfigStale:   state.ConfigStale,
		Drift:         diff.HasChanges(),
		NeedsReview:   len(diff.Conflicts) > 0,
		Diff:          diff,
	}, nil
}

func (a *App) comparePanelConfigLocked() (panelsync.ConfigDiff, error) {
	if a.panelStore == nil {
		return panelsync.ConfigDiff{}, fmt.Errorf("Panel 主机存储未初始化")
	}
	path, err := sshConfigPath()
	if err != nil {
		return panelsync.ConfigDiff{}, err
	}
	return panelsync.Compare(context.Background(), path, a.panelStore.Snapshot())
}

func (a *App) importPanelConfigLocked() (panelsync.ImportResult, error) {
	path, err := sshConfigPath()
	if err != nil {
		return panelsync.ImportResult{}, err
	}
	state := a.panelStore.Snapshot()
	result, err := panelsync.Import(context.Background(), path, state)
	if err != nil || result.NeedsReview || !result.Diff.HasChanges() {
		return result, err
	}
	if err := a.backupPanelStateLocked(); err != nil {
		return panelsync.ImportResult{}, err
	}
	result.State.ConfigStale = false
	result.State.LastError = ""
	if err := a.panelStore.Replace(result.State); err != nil {
		return panelsync.ImportResult{}, err
	}
	a.invalidateChangedPanelConnections(state, result.State)
	if err := a.syncLegacyGroupsFromPanel(result.State); err != nil {
		return panelsync.ImportResult{}, err
	}
	return result, nil
}

func (a *App) backupPanelStateLocked() error {
	if a.panelStore == nil {
		return fmt.Errorf("Panel 主机存储未初始化")
	}
	root, err := sshConfigPath()
	if err != nil {
		return err
	}
	files, err := panelsync.ReadTree(root)
	if err != nil {
		return err
	}
	backupRoot := filepath.Join(filepath.Dir(a.panelStore.Path()), "backups")
	if _, err := panelsync.CreateBackup(backupRoot, root, a.panelStore.Snapshot(), files); err != nil {
		return err
	}
	return panelsync.PruneBackups(backupRoot, 50)
}

// mutatePanelStateAndGenerate is the JSON-first mutation seam used by host and
// group services. Drift is checked against the pre-mutation snapshot first;
// the mutation itself may intentionally rename or remove generated config
// files, so generation skips the second drift check after the draft is saved.
// If anything after that point fails, the state remains available and is
// explicitly marked stale.
func (a *App) mutatePanelStateAndGenerate(testAliases []string, mutate func(*panelstore.State) error) error {
	return a.mutatePanelConfig(testAliases, "", false, mutate)
}

// Registration and deletion commit the config tree and Panel model together,
// so the caller can roll back its known_hosts change if either write fails.
func (a *App) mutateRegisteredHost(deletedAlias string, mutate func(*panelstore.State) error) error {
	return a.mutatePanelConfig(nil, deletedAlias, true, mutate)
}

func (a *App) mutatePanelConfig(testAliases []string, deletedAlias string, transactional bool, mutate func(*panelstore.State) error) error {
	if a == nil || a.panelStore == nil {
		return fmt.Errorf("Panel 主机存储未初始化")
	}
	a.panelConfigMu.Lock()
	defer a.panelConfigMu.Unlock()
	return a.mutatePanelConfigLocked(testAliases, deletedAlias, transactional, mutate)
}

// 在同一个配置锁内取得新版本，避免下一次主机编辑抢在分组步骤前替换连接。
func (a *App) saveRegisteredHost(alias string, result *HostSaveResult, mutate func(*panelstore.State) error) error {
	a.panelConfigMu.Lock()
	defer a.panelConfigMu.Unlock()
	if err := a.mutatePanelConfigLocked(nil, "", true, mutate); err != nil {
		return err
	}
	saved, _ := a.panelStore.ResolveHost(alias)
	result.ConnectionID = saved.ConnectionID
	return nil
}

func (a *App) mutatePanelConfigLocked(testAliases []string, deletedAlias string, transactional bool, mutate func(*panelstore.State) error) error {
	before := a.panelStore.Snapshot()
	next := a.panelStore.Snapshot()
	root, err := sshConfigPath()
	if err != nil {
		return err
	}
	files, err := panelsync.ReadTree(root)
	if err != nil {
		return err
	}
	if diff, err := panelsync.CompareTree(context.Background(), root, before, files); err != nil {
		return err
	} else if diff.HasChanges() {
		canDelete := deletedAlias != "" && diff.Imported != nil && len(diff.RemovedHosts) == 1 && diff.RemovedHosts[0] == deletedAlias
		for _, conflict := range diff.Conflicts {
			if conflict != fmt.Sprintf("Host %s 从 SSH 配置消失，可能丢失 Panel 密码或分组/备注", deletedAlias) {
				canDelete = false
			}
		}
		if !canDelete {
			err := fmt.Errorf("SSH 配置已被外部修改，请到配置页面处理差异后重试")
			_ = a.markPanelConfigStale(err)
			return err
		}
		next = *diff.Imported
		if host, ok := a.panelStore.GetHost(deletedAlias); ok {
			next.Hosts = append(next.Hosts, host)
		}
	}
	if err := a.backupPanelStateLocked(); err != nil {
		return err
	}
	if err := mutate(&next); err != nil {
		return err
	}
	if transactional {
		generation, err := panelsync.Generate(next)
		if err != nil {
			return err
		}
		if err := validateGeneratedConfig(next, generation); err != nil {
			return err
		}
		backupRoot := filepath.Join(filepath.Dir(a.panelStore.Path()), "backups")
		if _, err := panelsync.WriteVerified(root, backupRoot, next, generation, files, func() error {
			return a.recordGeneratedConfig(root, next, generation)
		}); err != nil {
			return err
		}
		a.invalidateChangedPanelConnections(before, next)
		return nil
	}
	next.ConfigStale = true
	next.LastError = ""
	if err := a.panelStore.Replace(next); err != nil {
		return err
	}
	a.invalidateChangedPanelConnections(before, next)
	_, err = a.generatePanelConfigLocked(testAliases, true)
	return err
}

func (a *App) invalidateChangedPanelConnections(before, after panelstore.State) {
	for _, alias := range changedConnectionAliases(before.Hosts, after.Hosts) {
		if a.agentPool != nil {
			a.agentPool.InvalidateConnection(alias)
		}
		if a.sshMgr != nil {
			a.sshMgr.Close(alias)
		}
	}
}

// generatePanelConfigLocked is the commit adapter shared by UI edits and
// ordinary host/group mutations. testAliases is intentionally narrow for
// normal host saves; nil means the explicit config editor tests every host.
func (a *App) generatePanelConfigLocked(testAliases []string, force bool) (panelsync.WriteResult, error) {
	if a.panelStore == nil {
		return panelsync.WriteResult{}, fmt.Errorf("Panel 主机存储未初始化")
	}
	fail := func(err error) (panelsync.WriteResult, error) {
		if err != nil {
			_ = a.markPanelConfigStale(err)
		}
		return panelsync.WriteResult{}, err
	}
	state := a.panelStore.Snapshot()
	if !force {
		diff, err := a.comparePanelConfigLocked()
		if err != nil {
			return fail(err)
		}
		if diff.HasChanges() {
			return fail(fmt.Errorf("SSH 配置已被外部修改，请先导入差异后再生成"))
		}
	}
	for _, alias := range testAliases {
		host, ok := a.panelStore.GetHost(alias)
		if !ok {
			return fail(fmt.Errorf("待测试的 Panel 主机不存在: %s", alias))
		}
		if _, err := a.testPanelHost(host); err != nil {
			return fail(err)
		}
	}
	if testAliases == nil {
		for _, host := range state.Hosts {
			if _, err := a.testPanelHost(host); err != nil {
				return fail(err)
			}
		}
	}
	generation, err := panelsync.Generate(state)
	if err != nil {
		return fail(err)
	}
	if err := validateGeneratedConfig(state, generation); err != nil {
		return fail(err)
	}
	root, err := sshConfigPath()
	if err != nil {
		return fail(err)
	}
	backupRoot := filepath.Join(filepath.Dir(a.panelStore.Path()), "backups")
	written, err := panelsync.Write(root, backupRoot, state, generation)
	if err != nil {
		_ = a.markPanelConfigStale(err)
		return panelsync.WriteResult{}, err
	}
	if err := a.recordGeneratedConfig(root, a.panelStore.Snapshot(), generation); err != nil {
		_ = a.markPanelConfigStale(err)
		return written, err
	}
	return written, nil
}

func (a *App) recordGeneratedConfig(root string, updated panelstore.State, generation panelsync.GenerationResult) error {
	files, err := panelsync.ReadTree(root)
	if err != nil {
		return err
	}
	updated.ConfigStale = false
	updated.LastError = ""
	updated.ConfigLayout.Files = make([]panelstore.ConfigFile, 0, len(files))
	for _, file := range files {
		updated.ConfigLayout.Files = append(updated.ConfigLayout.Files, panelstore.ConfigFile{
			Path: file.Path, Content: file.Content, Mode: file.Mode, SHA256: file.SHA256,
		})
	}
	updated.ConfigLayout.GeneratedFiles = make([]string, 0, len(generation.Files))
	for _, file := range generation.Files {
		updated.ConfigLayout.GeneratedFiles = append(updated.ConfigLayout.GeneratedFiles, file.Path)
	}
	updated.ConfigLayout.ManagedHosts = make([]string, 0, len(updated.Hosts))
	for _, host := range updated.Hosts {
		updated.ConfigLayout.ManagedHosts = append(updated.ConfigLayout.ManagedHosts, host.Alias)
	}
	updated.ConfigLayout.LastGenerated = generation.GeneratedAt
	return a.panelStore.Replace(updated)
}

func (a *App) markPanelConfigStale(cause error) error {
	if a.panelStore == nil {
		return nil
	}
	message := "配置生成失败"
	if cause != nil {
		message = cause.Error()
	}
	return a.panelStore.Update(func(state *panelstore.State) error {
		state.ConfigStale = true
		state.LastError = message
		return nil
	})
}

func (a *App) testPanelHost(host panelstore.PanelHost) (string, error) {
	if strings.TrimSpace(host.Alias) == "" {
		return "", fmt.Errorf("主机别名不能为空")
	}
	identity := ""
	identities := make([]string, 0, len(host.IdentityFiles))
	if len(host.IdentityFiles) > 0 {
		identity = expandTilde(host.IdentityFiles[0])
		for _, file := range host.IdentityFiles {
			identities = append(identities, expandTilde(file))
		}
	}
	opt := sshd.ConnectOption{
		Host: host.Alias, HostName: host.HostName, User: host.User,
		Port: host.Port, IdentityFile: identity, IdentityFiles: identities, Password: host.Password,
		ProxyJump: host.ProxyJump, ProxyCommand: host.ProxyCommand,
		IdentityAgent: expandTilde(host.IdentityAgent), ForwardAgent: host.ForwardAgent,
		HostKeyAlgos: host.HostKeyAlgos,
	}
	if opt.Password == "" && len(opt.IdentityFiles) == 0 &&
		(strings.TrimSpace(host.IdentityAgent) == "" || strings.EqualFold(strings.TrimSpace(host.IdentityAgent), "none")) &&
		os.Getenv("SSH_AUTH_SOCK") == "" {
		return "", fmt.Errorf("主机 %s 没有可用于 Panel 连接测试的密码或密钥", host.Alias)
	}
	if _, err := a.sshMgr.RunNew(opt, "true", sshd.RunOptions{Timeout: 15 * time.Second}); err != nil {
		return "", fmt.Errorf("主机 %s 连接测试失败: %w", host.Alias, err)
	}
	return fmt.Sprintf("主机 %s 连接测试通过", host.Alias), nil
}

func validateGeneratedConfig(state panelstore.State, generation panelsync.GenerationResult) error {
	tempRoot, err := os.MkdirTemp("", "1pannel-ssh-validate-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tempRoot)
	configPath := filepath.Join(tempRoot, "config")
	for _, file := range state.ConfigLayout.Files {
		if err := writeValidationFile(tempRoot, file.Path, file.Content); err != nil {
			return err
		}
	}
	for _, file := range generation.Files {
		content := file.Content
		if file.Path == "config" {
			include := filepath.ToSlash(filepath.Join(tempRoot, "config.d", "*"))
			content = strings.ReplaceAll(content, "Include ~/.ssh/config.d/*", "Include "+include)
		}
		if err := writeValidationFile(tempRoot, file.Path, content); err != nil {
			return err
		}
	}
	for _, relative := range generation.RemovedFiles {
		path := filepath.Join(tempRoot, filepath.FromSlash(relative))
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("清理待删除验证配置失败: %s: %w", relative, err)
		}
	}
	for _, host := range state.Hosts {
		cmd := exec.Command("ssh", "-G", "-F", configPath, host.Alias)
		prochide.Hide(cmd)
		if output, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("ssh -G 校验主机 %s 失败: %w: %s", host.Alias, err, strings.TrimSpace(string(output)))
		}
	}
	return nil
}

func writeValidationFile(root, relative, content string) error {
	path := filepath.Join(root, filepath.FromSlash(relative))
	clean, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	base, err := filepath.Abs(root)
	if err != nil {
		return err
	}
	if clean != base && !strings.HasPrefix(clean, base+string(filepath.Separator)) {
		return fmt.Errorf("验证配置路径越界: %s", relative)
	}
	if err := os.MkdirAll(filepath.Dir(clean), 0700); err != nil {
		return err
	}
	return os.WriteFile(clean, []byte(content), 0600)
}

func sshConfigPath() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("无法获取用户主目录: %w", err)
	}
	return filepath.Join(home, ".ssh", "config"), nil
}
