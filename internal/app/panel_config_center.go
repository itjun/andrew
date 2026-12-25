package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"sort"
	"strings"

	"github.com/google/uuid"

	"andrew/internal/panelstore"
	"andrew/internal/panelsync"
	"andrew/internal/prochide"
)

const panelPasswordMask = "••••••••"

// PanelConfigOverview is the compact state object used by the Config Center
// landing page. The existing PanelConfigStatus remains as a compatibility
// DTO for the settings page and older clients.
type PanelConfigOverview struct {
	PanelPath       string              `json:"panelPath"`
	SSHConfigPath   string              `json:"sshConfigPath"`
	Revision        uint64              `json:"revision"`
	ConfigHash      string              `json:"configHash"`
	HostCount       int                 `json:"hostCount"`
	GroupCount      int                 `json:"groupCount"`
	ConfigFileCount int                 `json:"configFileCount"`
	IncludeCount    int                 `json:"includeCount"`
	ConfigStale     bool                `json:"configStale"`
	Drift           bool                `json:"drift"`
	NeedsReview     bool                `json:"needsReview"`
	CanUseLocal     bool                `json:"canUseLocal"`
	LastError       string              `json:"lastError,omitempty"`
	LastGenerated   int64               `json:"lastGenerated"`
	LastBackup      *PanelBackupSummary `json:"lastBackup,omitempty"`
	Diff            PanelConfigDiff     `json:"diff"`
}

// PanelConfigFile is a safe, UI-oriented file descriptor. Content is
// returned only for files the Config Center can edit; panel.json content is
// always redacted by the backend before it reaches the renderer.
type PanelConfigFile struct {
	Path            string `json:"path"`
	DisplayPath     string `json:"displayPath"`
	AbsolutePath    string `json:"absolutePath"`
	Mode            uint32 `json:"mode"`
	Size            int64  `json:"size"`
	SHA256          string `json:"sha256"`
	UpdatedAt       int64  `json:"updatedAt"`
	Content         string `json:"content"`
	Source          string `json:"source"`
	Generated       bool   `json:"generated"`
	ExternalChanged bool   `json:"externalChanged"`
	PanelJSON       bool   `json:"panelJson"`
}

type PanelConfigFileDiff struct {
	Path             string `json:"path"`
	Kind             string `json:"kind"`
	PanelSHA256      string `json:"panelSha256,omitempty"`
	ExternalSHA256   string `json:"externalSha256,omitempty"`
	GeneratedSHA256  string `json:"generatedSha256,omitempty"`
	PanelContent     string `json:"panelContent,omitempty"`
	ExternalContent  string `json:"externalContent,omitempty"`
	GeneratedContent string `json:"generatedContent,omitempty"`
}

type PanelHostDiff struct {
	Alias     string   `json:"alias"`
	Kind      string   `json:"kind"`
	Fields    []string `json:"fields,omitempty"`
	Panel     string   `json:"panel,omitempty"`
	Candidate string   `json:"candidate,omitempty"`
}

type PanelConfigDiff struct {
	ChangedFiles []PanelConfigFileDiff `json:"changedFiles,omitempty"`
	AddedHosts   []string              `json:"addedHosts,omitempty"`
	RemovedHosts []string              `json:"removedHosts,omitempty"`
	ChangedHosts []string              `json:"changedHosts,omitempty"`
	HostDiff     []PanelHostDiff       `json:"hostDiff,omitempty"`
	Conflicts    []PanelConfigConflict `json:"conflicts,omitempty"`
	HasChanges   bool                  `json:"hasChanges"`
}

// PanelHostDraft intentionally does not expose the system-owned fields in
// panelstore.PanelHost. A masked password is merged with the current secret
// server-side; the mask is never written to panel.json.
type PanelHostDraft struct {
	Alias         string                   `json:"alias"`
	HostName      string                   `json:"hostName"`
	User          string                   `json:"user"`
	Port          string                   `json:"port,omitempty"`
	Password      string                   `json:"password,omitempty"`
	IdentityFiles []string                 `json:"identityFiles,omitempty"`
	ProxyJump     string                   `json:"proxyJump,omitempty"`
	ProxyCommand  string                   `json:"proxyCommand,omitempty"`
	IdentityAgent string                   `json:"identityAgent,omitempty"`
	ForwardAgent  bool                     `json:"forwardAgent,omitempty"`
	HostKeyAlgos  string                   `json:"hostKeyAlgos,omitempty"`
	PortForwards  []panelstore.PortForward `json:"portForwards,omitempty"`
	Note          string                   `json:"note,omitempty"`
	GroupID       string                   `json:"groupId,omitempty"`
	Order         int                      `json:"order,omitempty"`
	ExtraOptions  []panelstore.SSHOption   `json:"extraOptions,omitempty"`
}

type PanelStateDraft struct {
	Hosts        []PanelHostDraft        `json:"hosts"`
	Groups       []panelstore.PanelGroup `json:"groups"`
	ExtraOptions []panelstore.SSHOption  `json:"extraOptions,omitempty"`
}

type PanelConfigConflict struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`
	File     string `json:"file,omitempty"`
	Alias    string `json:"alias,omitempty"`
	Summary  string `json:"summary"`
	Panel    string `json:"panel,omitempty"`
	External string `json:"external,omitempty"`
	Resolved bool   `json:"resolved"`
}

type PanelBackupSummary struct {
	ID         string `json:"id"`
	Path       string `json:"path"`
	CreatedAt  int64  `json:"createdAt"`
	Revision   uint64 `json:"revision"`
	HostCount  int    `json:"hostCount"`
	GroupCount int    `json:"groupCount"`
	FileCount  int    `json:"fileCount"`
	Size       int64  `json:"size"`
	Operation  string `json:"operation"`
}

func (s *PanelConfig) GetOverview() (PanelConfigOverview, error) {
	a := (*App)(s)
	if a == nil || a.panelStore == nil {
		return PanelConfigOverview{}, fmt.Errorf("Panel 主机存储未初始化")
	}
	a.panelConfigMu.Lock()
	defer a.panelConfigMu.Unlock()
	return a.getPanelConfigOverviewLocked()
}

func (a *App) getPanelConfigOverviewLocked() (PanelConfigOverview, error) {
	root, err := sshConfigPath()
	if err != nil {
		return PanelConfigOverview{}, err
	}
	state := a.panelStore.Snapshot()
	files, err := panelsync.ReadTree(root)
	if err != nil {
		return PanelConfigOverview{}, err
	}
	diff, err := panelsync.CompareTree(context.Background(), root, state, files)
	if err != nil {
		return PanelConfigOverview{}, err
	}
	comparisonState, err := expectedPanelConfig(state)
	if err != nil {
		return PanelConfigOverview{}, err
	}
	structured := a.makePanelConfigDiff(comparisonState, files, diff, nil)
	overview := PanelConfigOverview{
		PanelPath:       a.panelStore.Path(),
		SSHConfigPath:   root,
		Revision:        state.Revision,
		ConfigHash:      configFilesHash(files),
		HostCount:       len(state.Hosts),
		GroupCount:      len(state.Groups),
		ConfigFileCount: len(files),
		IncludeCount:    countIncludeFiles(files),
		ConfigStale:     state.ConfigStale,
		Drift:           diff.HasChanges(),
		NeedsReview:     len(diff.Conflicts) > 0,
		CanUseLocal:     localConfigBlocker(structured.Conflicts) == "",
		LastError:       state.LastError,
		LastGenerated:   state.ConfigLayout.LastGenerated,
		Diff:            structured,
	}
	if backups, backupErr := a.listPanelBackupsLocked(); backupErr == nil && len(backups) > 0 {
		overview.LastBackup = &backups[0]
	}
	return overview, nil
}

func (s *PanelConfig) GetConfigTree() ([]PanelConfigFile, error) {
	a := (*App)(s)
	if a == nil || a.panelStore == nil {
		return nil, fmt.Errorf("Panel 主机存储未初始化")
	}
	a.panelConfigMu.Lock()
	defer a.panelConfigMu.Unlock()
	return a.getPanelConfigTreeLocked()
}

func (a *App) getPanelConfigTreeLocked() ([]PanelConfigFile, error) {
	root, err := sshConfigPath()
	if err != nil {
		return nil, err
	}
	state := a.panelStore.Snapshot()
	files, err := panelsync.ReadTree(root)
	if err != nil {
		return nil, err
	}
	snapshot := make(map[string]panelstore.ConfigFile, len(state.ConfigLayout.Files))
	for _, file := range state.ConfigLayout.Files {
		snapshot[file.Path] = file
	}
	generated := make(map[string]bool, len(state.ConfigLayout.GeneratedFiles))
	for _, path := range state.ConfigLayout.GeneratedFiles {
		generated[path] = true
	}
	out := make([]PanelConfigFile, 0, len(files)+1)
	panelPath := a.panelStore.Path()
	panelInfo, panelErr := os.Stat(panelPath)
	panelContent, err := json.MarshalIndent(a.editablePanelState(state), "", "  ")
	if err != nil {
		return nil, err
	}
	panelFile := PanelConfigFile{
		Path:         "panel.json",
		DisplayPath:  panelPath,
		AbsolutePath: panelPath,
		Content:      string(panelContent),
		Source:       "Panel JSON",
		PanelJSON:    true,
		Generated:    false,
	}
	if panelErr == nil {
		panelFile.Mode = uint32(panelInfo.Mode().Perm())
		panelFile.Size = panelInfo.Size()
		panelFile.UpdatedAt = panelInfo.ModTime().Unix()
		if raw, readErr := os.ReadFile(panelPath); readErr == nil {
			panelFile.SHA256 = panelstore.SHA256(raw)
			fullState, marshalErr := json.MarshalIndent(state, "", "  ")
			panelFile.ExternalChanged = marshalErr == nil && !bytes.Equal(raw, fullState)
		}
	}
	if panelFile.SHA256 == "" {
		panelFile.SHA256 = panelstore.SHA256(panelContent)
	}
	out = append(out, panelFile)
	for _, file := range files {
		absolute := filepath.Join(filepath.Dir(root), filepath.FromSlash(file.Path))
		info, statErr := os.Stat(absolute)
		old, hadSnapshot := snapshot[file.Path]
		out = append(out, PanelConfigFile{
			Path:            file.Path,
			DisplayPath:     absolute,
			AbsolutePath:    absolute,
			Mode:            file.Mode,
			Size:            int64(len(file.Content)),
			SHA256:          file.SHA256,
			UpdatedAt:       fileUpdatedAt(info, statErr),
			Content:         file.Content,
			Source:          "OpenSSH config",
			Generated:       generated[file.Path],
			ExternalChanged: !hadSnapshot || old.SHA256 != file.SHA256,
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].PanelJSON != out[j].PanelJSON {
			return out[i].PanelJSON
		}
		return out[i].Path < out[j].Path
	})
	return out, nil
}

func (s *PanelConfig) GetEditablePanelState() (PanelStateDraft, error) {
	a := (*App)(s)
	if a == nil || a.panelStore == nil {
		return PanelStateDraft{}, fmt.Errorf("Panel 主机存储未初始化")
	}
	return a.editablePanelState(a.panelStore.Snapshot()), nil
}

func (a *App) editablePanelState(state panelstore.State) PanelStateDraft {
	draft := PanelStateDraft{
		Hosts:        make([]PanelHostDraft, 0, len(state.Hosts)),
		Groups:       append([]panelstore.PanelGroup(nil), state.Groups...),
		ExtraOptions: append([]panelstore.SSHOption(nil), state.ExtraOptions...),
	}
	for _, host := range state.Hosts {
		draft.Hosts = append(draft.Hosts, PanelHostDraft{
			Alias: host.Alias, HostName: host.HostName, User: host.User, Port: host.Port,
			Password: maskedPassword(host.Password), IdentityFiles: append([]string(nil), host.IdentityFiles...),
			ProxyJump: host.ProxyJump, ProxyCommand: host.ProxyCommand, IdentityAgent: host.IdentityAgent,
			ForwardAgent: host.ForwardAgent, HostKeyAlgos: host.HostKeyAlgos,
			PortForwards: append([]panelstore.PortForward(nil), host.PortForwards...), Note: host.Note,
			GroupID: host.GroupID, Order: host.Order, ExtraOptions: append([]panelstore.SSHOption(nil), host.ExtraOptions...),
		})
	}
	return draft
}

func maskedPassword(password string) string {
	if strings.TrimSpace(password) == "" {
		return ""
	}
	return panelPasswordMask
}

func (a *App) listPanelBackupsLocked() ([]PanelBackupSummary, error) {
	root := filepath.Join(filepath.Dir(a.panelStore.Path()), "backups")
	entries, err := os.ReadDir(root)
	if os.IsNotExist(err) {
		return []PanelBackupSummary{}, nil
	}
	if err != nil {
		return nil, err
	}
	result := make([]PanelBackupSummary, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() || !safeBackupID(entry.Name()) {
			continue
		}
		path := filepath.Join(root, entry.Name())
		state, stateErr := panelstore.LoadStateFile(filepath.Join(path, "panel.json"))
		if stateErr != nil {
			continue
		}
		manifest, files, manifestErr := readBackupManifest(path)
		if manifestErr != nil {
			continue
		}
		created := manifest.CreatedAt
		if created == 0 {
			if info, statErr := entry.Info(); statErr == nil {
				created = info.ModTime().Unix()
			}
		}
		result = append(result, PanelBackupSummary{
			ID: entry.Name(), Path: path, CreatedAt: created, Revision: state.Revision,
			HostCount: len(state.Hosts), GroupCount: len(state.Groups), FileCount: len(files),
			Size: directorySize(path), Operation: "automatic",
		})
	}
	sort.SliceStable(result, func(i, j int) bool { return result[i].CreatedAt > result[j].CreatedAt })
	return result, nil
}

func safeBackupID(id string) bool {
	return id != "" && id != "." && id != ".." && filepath.Base(id) == id && !strings.ContainsAny(id, `/\\`) && !strings.ContainsAny(id, "\r\n")
}

func readBackupManifest(path string) (struct {
	Version   int                    `json:"version"`
	CreatedAt int64                  `json:"createdAt"`
	Files     []panelsync.ConfigFile `json:"files"`
}, []panelsync.ConfigFile, error) {
	var manifest struct {
		Version   int                    `json:"version"`
		CreatedAt int64                  `json:"createdAt"`
		Files     []panelsync.ConfigFile `json:"files"`
	}
	b, err := os.ReadFile(filepath.Join(path, "manifest.json"))
	if err != nil {
		return manifest, nil, fmt.Errorf("读取备份清单失败: %w", err)
	}
	if err := json.Unmarshal(b, &manifest); err != nil {
		return manifest, nil, fmt.Errorf("解析备份清单失败: %w", err)
	}
	return manifest, manifest.Files, nil
}

func (a *App) controlledPanelPath(input string) (string, error) {
	input = strings.TrimSpace(input)
	if input == "" {
		return "", fmt.Errorf("路径不能为空")
	}
	sshConfig, err := sshConfigPath()
	if err != nil {
		return "", err
	}
	sshDir := filepath.Dir(sshConfig)
	backupRoot := filepath.Join(filepath.Dir(a.panelStore.Path()), "backups")
	if !filepath.IsAbs(input) {
		switch filepath.ToSlash(input) {
		case "panel.json":
			input = a.panelStore.Path()
		case "config", "~/.ssh/config":
			input = sshConfig
		case "config.d", "~/.ssh/config.d":
			input = filepath.Join(sshDir, "config.d")
		case "backups":
			input = backupRoot
		default:
			input = filepath.Join(sshDir, filepath.FromSlash(input))
		}
	}
	clean, err := filepath.Abs(filepath.Clean(input))
	if err != nil {
		return "", err
	}
	allowedFiles := []string{filepath.Clean(a.panelStore.Path()), filepath.Clean(sshConfig)}
	allowedDirs := []string{filepath.Clean(filepath.Join(sshDir, "config.d")), filepath.Clean(backupRoot)}
	ok := false
	for _, file := range allowedFiles {
		if clean == file {
			ok = true
			break
		}
	}
	if !ok {
		for _, dir := range allowedDirs {
			if clean == dir || strings.HasPrefix(clean, dir+string(filepath.Separator)) {
				ok = true
				break
			}
		}
	}
	if !ok {
		return "", fmt.Errorf("路径不在 Panel 配置白名单内: %s", input)
	}
	if info, err := os.Lstat(clean); err == nil && info.Mode()&os.ModeSymlink != 0 {
		return "", fmt.Errorf("拒绝打开符号链接路径: %s", clean)
	}
	return clean, nil
}

func openPanelPath(path string, reveal bool) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		if reveal {
			cmd = exec.Command("open", "-R", path)
		} else {
			cmd = exec.Command("open", path)
		}
	case "windows":
		if reveal {
			cmd = exec.Command("explorer", "/select,"+path)
		} else {
			cmd = exec.Command("cmd", "/c", "start", "", path)
		}
	default:
		if reveal {
			path = filepath.Dir(path)
		}
		cmd = exec.Command("xdg-open", path)
	}
	prochide.Hide(cmd)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("打开配置路径失败: %w", err)
	}
	return nil
}

func stateFromPanelDraft(base panelstore.State, draft PanelStateDraft) (panelstore.State, error) {
	next := base
	next.Hosts = make([]panelstore.PanelHost, 0, len(draft.Hosts))
	old := make(map[string]panelstore.PanelHost, len(base.Hosts))
	for _, host := range base.Hosts {
		old[host.Alias] = host
	}
	for _, draftHost := range draft.Hosts {
		host := panelstore.PanelHost{
			Alias: strings.TrimSpace(draftHost.Alias), HostName: strings.TrimSpace(draftHost.HostName), User: strings.TrimSpace(draftHost.User), Port: strings.TrimSpace(draftHost.Port), Password: draftHost.Password,
			IdentityFiles: append([]string(nil), draftHost.IdentityFiles...), ProxyJump: draftHost.ProxyJump, ProxyCommand: draftHost.ProxyCommand, IdentityAgent: draftHost.IdentityAgent,
			ForwardAgent: draftHost.ForwardAgent, HostKeyAlgos: draftHost.HostKeyAlgos, PortForwards: append([]panelstore.PortForward(nil), draftHost.PortForwards...), Note: draftHost.Note,
			GroupID: draftHost.GroupID, Order: draftHost.Order, ExtraOptions: append([]panelstore.SSHOption(nil), draftHost.ExtraOptions...),
		}
		if host.Password == panelPasswordMask {
			if previous, ok := old[host.Alias]; ok {
				host.Password = previous.Password
			}
		}
		next.Hosts = append(next.Hosts, host)
	}
	next.Groups = append([]panelstore.PanelGroup(nil), draft.Groups...)
	next.ExtraOptions = append([]panelstore.SSHOption(nil), draft.ExtraOptions...)
	next.ConfigStale = true
	next.LastError = ""
	return next, nil
}

func changedConnectionAliases(before, after []panelstore.PanelHost) []string {
	left := make(map[string]panelstore.PanelHost, len(before))
	right := make(map[string]panelstore.PanelHost, len(after))
	for _, host := range before {
		left[host.Alias] = host
	}
	for _, host := range after {
		right[host.Alias] = host
	}
	changed := make([]string, 0)
	for alias, host := range right {
		previous, ok := left[alias]
		if !ok || !reflect.DeepEqual(connectionShapeOf(previous), connectionShapeOf(host)) {
			changed = append(changed, alias)
		}
	}
	sort.Strings(changed)
	return changed
}

type panelConnectionShape struct {
	HostName      string
	User          string
	Port          string
	Password      string
	IdentityFiles []string
	ProxyJump     string
	ProxyCommand  string
	IdentityAgent string
	ForwardAgent  bool
	HostKeyAlgos  string
	PortForwards  []panelstore.PortForward
	ExtraOptions  []panelstore.SSHOption
}

func connectionShapeOf(host panelstore.PanelHost) panelConnectionShape {
	port := host.Port
	if port == "" {
		port = "22"
	}
	return panelConnectionShape{HostName: host.HostName, User: host.User, Port: port, Password: host.Password, IdentityFiles: append([]string(nil), host.IdentityFiles...), ProxyJump: host.ProxyJump, ProxyCommand: host.ProxyCommand, IdentityAgent: host.IdentityAgent, ForwardAgent: host.ForwardAgent, HostKeyAlgos: host.HostKeyAlgos, PortForwards: append([]panelstore.PortForward(nil), host.PortForwards...), ExtraOptions: append([]panelstore.SSHOption(nil), host.ExtraOptions...)}
}

func hostByAlias(hosts []panelstore.PanelHost, alias string) (panelstore.PanelHost, bool) {
	for _, host := range hosts {
		if host.Alias == alias {
			return host, true
		}
	}
	return panelstore.PanelHost{}, false
}

func panelFile(files []panelstore.ConfigFile, path string) (panelstore.ConfigFile, bool) {
	for _, file := range files {
		if file.Path == path {
			return file, true
		}
	}
	return panelstore.ConfigFile{}, false
}

func (a *App) makePanelConfigDiff(state panelstore.State, current []panelsync.ConfigFile, diff panelsync.ConfigDiff, generated *panelsync.GenerationResult) PanelConfigDiff {
	var generation panelsync.GenerationResult
	if generated != nil {
		generation = *generated
	}
	result := PanelConfigDiff{
		AddedHosts: append([]string(nil), diff.AddedHosts...), RemovedHosts: append([]string(nil), diff.RemovedHosts...), ChangedHosts: append([]string(nil), diff.ChangedHosts...),
		Conflicts: a.publicConfigConflicts(diff.Conflicts, state, state, current),
	}
	result.ChangedFiles = a.makeFileDiff(state, current, generation)
	result.HostDiff = makeHostDiff(state.Hosts, state.Hosts)
	result.HasChanges = diff.HasChanges() || len(result.ChangedFiles) > 0
	return result
}

func (a *App) makeFileDiff(state panelstore.State, current []panelsync.ConfigFile, generation panelsync.GenerationResult) []PanelConfigFileDiff {
	panelFiles := make(map[string]panelstore.ConfigFile, len(state.ConfigLayout.Files))
	for _, file := range state.ConfigLayout.Files {
		panelFiles[file.Path] = file
	}
	externalFiles := make(map[string]panelsync.ConfigFile, len(current))
	for _, file := range current {
		externalFiles[file.Path] = file
	}
	hasGeneration := len(generation.Files) > 0 || len(generation.RemovedFiles) > 0 || generation.GeneratedAt != 0
	generatedFiles := make(map[string]panelsync.ConfigFile, len(generation.Files))
	for _, file := range generation.Files {
		generatedFiles[file.Path] = file
	}
	paths := make(map[string]bool)
	for path := range panelFiles {
		paths[path] = true
	}
	for path := range externalFiles {
		paths[path] = true
	}
	for path := range generatedFiles {
		paths[path] = true
	}
	out := make([]PanelConfigFileDiff, 0, len(paths))
	for path := range paths {
		panelFile := panelFiles[path]
		externalFile := externalFiles[path]
		generatedFile := generatedFiles[path]
		panelHash := panelFile.SHA256
		if panelHash == "" && panelFile.Content != "" {
			panelHash = panelstore.SHA256([]byte(panelFile.Content))
		}
		externalHash := externalFile.SHA256
		generatedHash := generatedFile.SHA256
		kind := "unchanged"
		if !okConfigFile(panelFiles, path) && okConfigFile(externalFiles, path) {
			kind = "added"
		} else if okConfigFile(panelFiles, path) && !okConfigFile(externalFiles, path) {
			kind = "removed"
		} else if panelHash != externalHash || (hasGeneration && (externalHash != generatedHash || panelHash != generatedHash)) {
			kind = "changed"
		}
		if kind == "unchanged" {
			continue
		}
		out = append(out, PanelConfigFileDiff{Path: path, Kind: kind, PanelSHA256: panelHash, ExternalSHA256: externalHash, GeneratedSHA256: generatedHash, PanelContent: panelFile.Content, ExternalContent: externalFile.Content, GeneratedContent: generatedFile.Content})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out
}

func okConfigFile[T any](files map[string]T, path string) bool {
	_, ok := files[path]
	return ok
}

func makeHostDiff(before, after []panelstore.PanelHost) []PanelHostDiff {
	left := make(map[string]panelstore.PanelHost, len(before))
	right := make(map[string]panelstore.PanelHost, len(after))
	for _, host := range before {
		left[host.Alias] = host
	}
	for _, host := range after {
		right[host.Alias] = host
	}
	aliases := make(map[string]bool)
	for alias := range left {
		aliases[alias] = true
	}
	for alias := range right {
		aliases[alias] = true
	}
	out := make([]PanelHostDiff, 0, len(aliases))
	for alias := range aliases {
		old, oldOK := left[alias]
		next, nextOK := right[alias]
		kind := "changed"
		if !oldOK {
			kind = "added"
		} else if !nextOK {
			kind = "removed"
		}
		if oldOK && nextOK && reflect.DeepEqual(old, next) {
			continue
		}
		fields := changedHostFields(old, next)
		out = append(out, PanelHostDiff{Alias: alias, Kind: kind, Fields: fields, Panel: redactedHostJSON(old, oldOK), Candidate: redactedHostJSON(next, nextOK)})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Alias < out[j].Alias })
	return out
}

func changedHostFields(before, after panelstore.PanelHost) []string {
	var fields []string
	if before.HostName != after.HostName {
		fields = append(fields, "HostName")
	}
	if before.User != after.User {
		fields = append(fields, "User")
	}
	if before.Port != after.Port {
		fields = append(fields, "Port")
	}
	if before.Password != after.Password {
		fields = append(fields, "Password")
	}
	if !reflect.DeepEqual(before.IdentityFiles, after.IdentityFiles) {
		fields = append(fields, "IdentityFile")
	}
	if before.ProxyJump != after.ProxyJump {
		fields = append(fields, "ProxyJump")
	}
	if before.ProxyCommand != after.ProxyCommand {
		fields = append(fields, "ProxyCommand")
	}
	if before.IdentityAgent != after.IdentityAgent {
		fields = append(fields, "IdentityAgent")
	}
	if before.ForwardAgent != after.ForwardAgent {
		fields = append(fields, "ForwardAgent")
	}
	if before.HostKeyAlgos != after.HostKeyAlgos {
		fields = append(fields, "HostKeyAlgorithms")
	}
	if !reflect.DeepEqual(before.PortForwards, after.PortForwards) {
		fields = append(fields, "PortForward")
	}
	if before.Note != after.Note {
		fields = append(fields, "Note")
	}
	if before.GroupID != after.GroupID {
		fields = append(fields, "Group")
	}
	if before.Order != after.Order {
		fields = append(fields, "Order")
	}
	if !reflect.DeepEqual(before.ExtraOptions, after.ExtraOptions) {
		fields = append(fields, "ExtraOptions")
	}
	return fields
}

func redactedHostJSON(host panelstore.PanelHost, ok bool) string {
	if !ok {
		return ""
	}
	host.Password = maskedPassword(host.Password)
	b, _ := json.MarshalIndent(host, "", "  ")
	return string(b)
}

func (a *App) publicConfigConflicts(conflicts []string, panel, external panelstore.State, files []panelsync.ConfigFile) []PanelConfigConflict {
	result := make([]PanelConfigConflict, 0, len(conflicts))
	for _, summary := range conflicts {
		conflict := PanelConfigConflict{ID: uuid.NewString(), Kind: "config", Summary: summary}
		if strings.HasPrefix(summary, "Host ") {
			rest := strings.TrimPrefix(summary, "Host ")
			if space := strings.IndexByte(rest, ' '); space >= 0 {
				conflict.Alias = rest[:space]
			}
			if strings.Contains(summary, "从 SSH 配置消失") {
				conflict.Kind = "host-removed"
				conflict.Panel = redactedHostJSON(hostForAlias(panel.Hosts, conflict.Alias), true)
			} else {
				conflict.Kind = "host-duplicate"
				conflict.Panel = redactedHostJSON(hostForAlias(panel.Hosts, conflict.Alias), true)
				conflict.External = redactedHostJSON(hostForAlias(external.Hosts, conflict.Alias), true)
			}
		} else if strings.HasPrefix(summary, "文件 ") {
			conflict.Kind = "file"
			rest := strings.TrimPrefix(summary, "文件 ")
			if end := strings.Index(rest, " 包含"); end >= 0 {
				conflict.File = rest[:end]
			}
			if file, ok := panelFile(panel.ConfigLayout.Files, conflict.File); ok {
				conflict.Panel = file.Content
			}
		}
		result = append(result, conflict)
	}
	return result
}

func hostForAlias(hosts []panelstore.PanelHost, alias string) panelstore.PanelHost {
	host, _ := hostByAlias(hosts, alias)
	return host
}

func countIncludeFiles(files []panelsync.ConfigFile) int {
	if len(files) <= 1 {
		return 0
	}
	return len(files) - 1
}

func configFilesHash(files []panelsync.ConfigFile) string {
	ordered := append([]panelsync.ConfigFile(nil), files...)
	sort.Slice(ordered, func(i, j int) bool { return ordered[i].Path < ordered[j].Path })
	h := sha256.New()
	for _, file := range ordered {
		_, _ = io.WriteString(h, file.Path)
		_, _ = h.Write([]byte{0})
		contentHash := panelstore.SHA256([]byte(file.Content))
		if file.Content == "" && file.SHA256 != "" {
			contentHash = file.SHA256
		}
		_, _ = io.WriteString(h, contentHash)
		_, _ = h.Write([]byte{0})
		_, _ = io.WriteString(h, fmt.Sprintf("%d", file.Mode))
		_, _ = h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil))
}

func fileUpdatedAt(info os.FileInfo, err error) int64 {
	if err != nil || info == nil {
		return 0
	}
	return info.ModTime().Unix()
}

func directorySize(root string) int64 {
	var total int64
	_ = filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err == nil && info != nil && info.Mode().IsRegular() {
			total += info.Size()
		}
		return nil
	})
	return total
}

func safeConfigRelative(path string) bool {
	clean := filepath.Clean(filepath.FromSlash(path))
	return clean != "." && clean != "" && !filepath.IsAbs(path) && clean != ".." && !strings.HasPrefix(clean, ".."+string(filepath.Separator))
}
