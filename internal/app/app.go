package app

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"sync"
	"time"

	"andrew/internal/agentcli"
	"andrew/internal/agentinstall"
	"andrew/internal/alerthistory"
	"andrew/internal/appdata"
	"andrew/internal/appsession"
	"andrew/internal/boardhttp"
	"andrew/internal/certnotify"
	"andrew/internal/desktop"
	"andrew/internal/groups"
	"andrew/internal/hosticon"
	"andrew/internal/hostmeta"
	"andrew/internal/javaproc"
	"andrew/internal/localsys"
	"andrew/internal/macui"
	"andrew/internal/monitor"
	"andrew/internal/notifysubs"
	"andrew/internal/panelstore"
	"andrew/internal/speedtest"
	"andrew/internal/sshd"
	"andrew/internal/updater"
	"andrew/internal/windowmaterial"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

// macTrafficLightBand 红绿灯垂直居中带高度，对齐前端整窗通栏 .shell-app-toolbar（40px）。
const macTrafficLightBand = 40

// macInvisibleTitleBarHeight 置 0：原生顶栏拖拽带会吞导航按钮的首次点击
// （焦点离开 Terminal input，但 Vue click 不到）。窗口拖动改由前端 gap/no-drag 控制。
const macInvisibleTitleBarHeight = 0

// App 是应用核心对象：持有全部共享依赖。
// 对外暴露的前端方法不再直接挂在 App 上，而是按域拆分为多个 v3 Service
// （Hosts / Groups / Overview / Monitor / Files / Certs / Icons / System / Backup），
// 每个 Service 都是 App 的 defined type（字段共享，方法隔离）。
type App struct {
	resources               Resources
	sshMgr                  *sshd.Manager
	javaConfigs             javaproc.Cache
	collector               *monitor.Collector
	agentPool               *agentcli.Pool
	installer               *agentinstall.Installer
	groups                  *groups.Store
	panelStore              *panelstore.Store
	hostIcons               *hosticon.Store
	hostMeta                *hostmeta.Store
	alertHistory            *alerthistory.Store
	appSessions             *appsession.Store
	appSessionStop          chan struct{}
	appSessionOnce          sync.Once
	notifySubs              *notifysubs.Store
	certNotify              *certnotify.Store
	speedTest               *speedtest.Service
	updates                 *updateController
	launchAtLogin           *launchAtLoginManager
	panelConfigMu           sync.Mutex
	panelConfigStop         chan struct{}
	panelPreviews           map[string]panelConfigPreviewRecord
	applicationRestoreError string
	applicationDataMu       sync.Mutex
	zshSetupMu              sync.Mutex
	zshSetups               map[string]*ZshSetupTask
	agentOperationMu        sync.Mutex
	agentOperations         map[string]bool

	app        *application.App
	mainWindow *application.WebviewWindow
	notifier   *notifications.NotificationService

	boardHTTP *boardhttp.Server // 内网只读看板 HTTP 网关

	themeAppearance        macui.AppearanceMode // light / dark / auto，由前端设置同步
	themeMu                sync.Mutex           // themeAppearance / appearanceLastDark 的锁（Linux 外观监听与聚焦核对并发读写）
	windowTheme            *windowThemeManager
	themeStartupReady      bool // 原生材质和前端颜色已就绪，或启动等待已超时
	themeStartupTimer      *time.Timer
	themeObserverMu        sync.Mutex
	stopThemeObserver      func()
	themeStopped           bool
	appearanceWatchMu      sync.Mutex // Linux 桌面深浅色门户监听
	stopAppearanceWatch    func()
	stopAppearanceFocus    func() // 主窗口聚焦时向门户核对的钩子
	appearanceWatchStopped bool
	appearanceLastDark     *bool // 上次落到 GTK 的深浅色（themeMu 保护）

	showMu       sync.Mutex
	sized        bool // 启动时已按屏幕计算尺寸
	shown        bool
	ready        bool // Wails 已进入运行态（impl 就绪，窗口 API 可安全调用）
	resizeSave   *time.Timer
	mainBounds   windowBounds
	mainBoundsOK bool
}

// 按 grilling 时定下的策略：
//   - 错误处理静默失败 + 红色徽章 + 断线 30s 才重试
const RetryInterval = 30 * time.Second

func mainWindowBackgroundColour() application.RGBA {
	// 启动骨架与经典模式底色；云母由可切换的原生控制器管理。
	return application.NewRGB(238, 238, 238)
}

// NewApp 构造并配置 Wails v3 应用：窗口 / 服务 / 文件拖放 / 生命周期。
// 资源由入口嵌入并传入；返回的 *application.App 由 main.go 调用 Run。
func NewApp(resources Resources) *application.App {
	sshMgr := sshd.NewManager()
	ns := notifications.New()
	core := &App{
		resources:     resources,
		sshMgr:        sshMgr,
		installer:     agentinstall.New(sshMgr),
		panelPreviews: make(map[string]panelConfigPreviewRecord),
		notifier:      ns,
	}
	app := application.New(application.Options{
		// 用户可见名称保持 Andrew。Wails 会把 Name 洗成 org.wails.andrew 当作 GTK
		// application id，该 id 不合法；Linux 上在 gtk_app_id_linux.go 里替换。
		Name:        "Andrew",
		Description: "Your Infrastructure Caretaker",
		Services: []application.Service{
			application.NewService((*Hosts)(core)),
			application.NewService((*PanelConfig)(core)),
			application.NewService((*Groups)(core)),
			application.NewService((*Overview)(core)),
			application.NewService((*Monitor)(core)),
			application.NewService((*LocalApps)(core)),
			application.NewService((*LocalSys)(core)),
			application.NewService((*Agent)(core)),
			application.NewService((*Files)(core)),
			application.NewService((*Certs)(core)),
			application.NewService((*Icons)(core)),
			application.NewService((*System)(core)),
			application.NewService((*Backup)(core)),
			application.NewService((*AlertHistory)(core)),
			application.NewService((*NotifySubs)(core)),
			application.NewService((*CertNotify)(core)),
			application.NewService((*SpeedTest)(core)),
			application.NewService((*AppUpdate)(core)),
			application.NewService((*AppSession)(core)),
			application.NewService((*AppStore)(core)),
			application.NewService(ns),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(resources.Frontend),
		},
		// 单实例：重复启动不落第二份进程（双开会撞存储与看板端口），而是
		// 把已运行实例的主窗拉到前台后自身退出。锁在 application.New 内
		// 获取，晚于 main.go 重启接力的 1.5s 等待，更新重启不受影响；
		// build.py 编译前也会先杀旧进程。UniqueID 取模块名，不随用户可见
		// 名称（Andrew）变化。
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: "andrew",
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				core.focusFromSecondInstance()
			},
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
		Windows: application.WindowsOptions{
			DisableQuitOnLastWindowClosed: true,
		},
		Linux: application.LinuxOptions{
			DisableQuitOnLastWindowClosed: true,
			// GTK/D-Bus 和 Wayland 窗口标识都与桌面文件同名，供 GNOME 匹配图标。
			ApplicationID: "com.itjun.andrew",
			ProgramName:   "com.itjun.andrew",
		},
		ShouldQuit: core.shouldQuit,
		OnShutdown: core.shutdown,
		Icon:       appIcon(resources.AppIcon),
	})
	core.app = app
	// Single-instance ownership is established before a pending restore touches
	// disk. No store, cache or background writer may load before this point.
	if err := appdata.MigrateLegacy(); err != nil {
		app.Logger.Error("迁移应用数据目录失败", "error", err)
	}
	if err := applyPendingApplicationRestore(); err != nil {
		core.applicationRestoreError = "应用数据恢复失败，可使用恢复前的自动备份重试：" + err.Error()
		app.Logger.Error("恢复应用数据失败", "error", err)
	}
	core.windowTheme = newWindowThemeManager(windowmaterial.Candidates(), windowmaterial.Capability, func(material string) error {
		return windowmaterial.Apply(core.mainWindow, material)
	})
	core.agentPool = agentcli.NewPool(sshMgr, func(host string) (sshd.ConnectOption, error) {
		return core.connectOptionFor(host)
	})
	core.speedTest = core.newSpeedTest()
	core.updates = newUpdateController(core)
	core.launchAtLogin = &launchAtLoginManager{path: launchAtLoginPath()}
	switch {
	case !application.System.IsDesktop():
		core.launchAtLogin.reason = "当前运行环境不支持开机启动"
	case app.Env.Info().Debug:
		core.launchAtLogin.reason = "开发预览不注册开机启动，请在正式应用中设置"
	default:
		core.launchAtLogin.startup = app.Autostart
		if err := core.launchAtLogin.initialize(); err != nil {
			app.Logger.Error("初始化开机启动失败", "error", err)
		}
	}
	desktop.SetService(ns)

	// 主窗口等待材质和颜色就绪；1.5 秒后仍未就绪则显示经典骨架。
	if bounds, ok := loadMainWindowBounds(); ok {
		core.mainBounds = bounds
		core.mainBoundsOK = bounds.PositionSet
	}
	winOpts := application.WebviewWindowOptions{
		Name:                       "main",
		Title:                      "Andrew",
		Width:                      1280,
		Height:                     800,
		MinWidth:                   windowMinW,
		MinHeight:                  windowMinH,
		BackgroundColour:           mainWindowBackgroundColour(),
		Hidden:                     true,
		InitialPosition:            application.WindowCentered,
		EnableFileDrop:             true,
		DefaultContextMenuDisabled: true,
		Mac: application.MacWindow{
			TitleBar:                application.MacTitleBarHidden,
			InvisibleTitleBarHeight: macInvisibleTitleBarHeight,
			Backdrop:                application.MacBackdropNormal,
		},
		// 每次启动重新读取入口 HTML，避免 WebView 沿用上次安装的旧页面；
		// JS/CSS 仍使用 Vite 的内容哈希，设置与消息数据的存储 origin 不变。
		URL: fmt.Sprintf("/?launch=%d", time.Now().UnixNano()),
	}
	// Windows/Linux：无系统标题栏/菜单，窗口按钮画在应用内标题栏。
	// macOS 继续隐藏系统标题栏、保留左上红绿灯（不走 Frameless，否则红绿灯会被藏掉）。
	if goruntime.GOOS != "darwin" {
		winOpts.Frameless = true
		winOpts.Windows.DisableMenu = true
		winOpts.Windows.NonClientRegionSupport = true
	}
	windowmaterial.ConfigureWindow(&winOpts)
	win := app.Window.NewWithOptions(winOpts)
	core.mainWindow = win
	core.interceptMainWindowClose(win)
	core.installBackgroundTray(app)
	if goruntime.GOOS == "darwin" {
		app.Event.RegisterApplicationEventHook(events.Mac.ApplicationShouldHandleReopen, func(e *application.ApplicationEvent) {
			core.showMu.Lock()
			ready := core.ready
			core.showMu.Unlock()
			if ready && !e.Context().HasVisibleWindows() {
				e.Cancel()
				(*System)(core).FocusMainWindow()
			}
		})
	}

	// 启动默认浅色；前端加载设置后会再调 SetThemeAppearance
	core.themeAppearance = macui.AppearanceLight
	macui.SetWindowAppearance(win, core.themeAppearance)

	// 屏幕尺寸计算与主题初始化独立，前端确认后才显示窗口。
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		core.markReady()
		core.startWindowTheme()
		macui.InstallDisplayRecovery(win)
		core.fitStartupWindow()
		core.maybeShowMainWindow()
		// 请求系统通知授权；失败则静默降级（不发系统通知，不回退 osascript）
		go func() {
			ok, err := ns.RequestNotificationAuthorization()
			if err != nil || !ok {
				desktop.SetAuthorized(false)
				if err != nil {
					app.Logger.Warn("系统通知授权失败，已降级为仅应用内历史", "error", err)
				}
				return
			}
			desktop.SetAuthorized(true)
		}()
		core.startAlertPollKeepalive()
		core.startLocalDiskStartupCheck()
		core.startBoardHTTP()
		core.updates.start()
	})
	win.OnWindowEvent(events.Common.WindowDidResize, func(*application.WindowEvent) {
		// Linux 不得在缩放事件里再 SetSize：创建时的 Min 约束已由窗口管理器在
		// 交互式拖拽中平滑钳制，事件内强制会与拖拽锚点互相拉扯，四角拖动时
		// 窗口反复弹跳。Windows 保留（应对启动期隐藏窗口 bounds 异常的兜底）。
		if goruntime.GOOS != "linux" {
			core.enforceMinSize()
		}
		core.scheduleSaveGeom()
		macui.ApplyCenteredTrafficLights(win)
	})
	win.OnWindowEvent(events.Common.WindowDidMove, func(*application.WindowEvent) {
		core.scheduleSaveGeom()
	})
	go func() {
		// 首拍尽快试：主题握手成功时 ApplicationStarted 路径已 Show；
		// 这里只兜底竞态落空，不必再空等 800ms。间隔从 50ms 起指数退避到 200ms。
		delay := 50 * time.Millisecond
		for i := 0; i < 20; i++ {
			time.Sleep(delay)
			core.fitStartupWindow()
			core.forceShowMainWindow()
			core.showMu.Lock()
			done := core.sized && core.shown
			core.showMu.Unlock()
			if done && win.IsVisible() {
				return
			}
			if delay < 200*time.Millisecond {
				delay *= 2
			}
		}
	}()
	// 初始化本地存储与采集器
	if store, err := groups.NewStore(appdata.DirName); err != nil {
		app.Logger.Error("初始化分组存储失败", "error", err)
	} else {
		core.groups = store
	}
	if hi, err := hosticon.NewStore(appdata.DirName); err != nil {
		app.Logger.Error("初始化主机图标存储失败", "error", err)
	} else {
		core.hostIcons = hi
	}
	if hm, err := hostmeta.NewStore(appdata.DirName); err != nil {
		app.Logger.Error("初始化主机备注存储失败", "error", err)
	} else {
		core.hostMeta = hm
	}
	if store, err := panelstore.NewStore(appdata.DirName); err != nil {
		app.Logger.Error("初始化 Panel 主机存储失败", "error", err)
	} else {
		core.panelStore = store
		if err := core.bootstrapPanelState(); err != nil {
			app.Logger.Error("初始化 Panel 主机模型失败", "error", err)
		}
		core.startPanelConfigWatcher()
	}
	if ah, err := alerthistory.NewStore(appdata.DirName); err != nil {
		app.Logger.Error("初始化告警历史存储失败", "error", err)
	} else {
		core.alertHistory = ah
	}
	core.startAppSession()
	if nsStore, err := notifysubs.NewStore(appdata.DirName); err != nil {
		app.Logger.Error("初始化通知订阅存储失败", "error", err)
	} else {
		core.notifySubs = nsStore
	}
	if cnStore, err := certnotify.NewStore(appdata.DirName); err != nil {
		app.Logger.Error("初始化证书通知状态失败", "error", err)
	} else {
		core.certNotify = cnStore
	}
	core.collector = monitor.NewCollector(sshMgr)

	// 系统通知点击 → 聚焦主窗 + 通知前端打开对应主机告警历史
	ns.OnNotificationResponse(func(result notifications.NotificationResult) {
		if result.Error != nil {
			return
		}
		if result.Response.ActionIdentifier != "" &&
			result.Response.ActionIdentifier != notifications.DefaultActionIdentifier {
			return
		}
		if stringFromUserInfo(result.Response.UserInfo, "kind") == "update" {
			(*System)(core).FocusMainWindow()
			app.Event.Emit("update-show", nil)
			return
		}
		host := stringFromUserInfo(result.Response.UserInfo, "host")
		eventID := stringFromUserInfo(result.Response.UserInfo, "eventId")
		if eventID == "" {
			eventID = strings.TrimSpace(result.Response.ID)
		}
		(*System)(core).FocusMainWindow()
		app.Event.Emit("alert-open-host", map[string]string{
			"host":    host,
			"eventId": eventID,
		})
	})

	app.Event.On("storage-access-cancel", func(*application.CustomEvent) {
		localsys.CancelStorageReopen()
	})
	app.Event.On("storage-access-granted", func(*application.CustomEvent) {
		if core.mainWindow != nil && core.mainWindow.IsVisible() {
			macui.ActivateFromSystemSettings()
		}
	})

	// 应用内「重启应用」：前端确认后再发事件
	app.Event.On("app-restart", func(*application.CustomEvent) {
		core.restartApp()
	})
	app.Event.On("app-quit-for-real", func(*application.CustomEvent) {
		core.quitForReal()
	})
	app.Event.On("app-hide-to-background", func(*application.CustomEvent) {
		core.hideToBackground()
	})
	// 必须显式设菜单：Wails 在 nil 时会装 DefaultApplicationMenu（含 View→Reload），
	// 会抢走 ⌘R。macOS 留 App 菜单 + Edit（否则 ⌘C/⌘V 无法进 WebView 输入框）。
	// Linux（GTK4）菜单为 nil 时窗口不挂菜单栏，installMinimalMenu 内直接跳过。
	core.installMinimalMenu(app)

	// 文件拖放：v2 的 OnFileDrop 回调 → v3 窗口事件 → 转发为前端自定义事件
	// 前端 useFileUpload / TerminalView / CertsView 订阅 "file:drop"
	win.OnWindowEvent(events.Common.WindowFilesDropped, func(e *application.WindowEvent) {
		files := e.Context().DroppedFiles()
		if len(files) > 0 {
			app.Event.Emit("file:drop", files)
		}
	})

	// 只触发本机网络隐私提示（macOS）；启动不再对全部主机 SSH/agent 探活。
	go func() {
		sshd.TriggerLocalNetworkPrivacy()
	}()

	return app
}

func (a *App) shutdown() {
	a.endAppSession()
	a.showMu.Lock()
	if a.themeStartupTimer != nil {
		a.themeStartupTimer.Stop()
	}
	a.showMu.Unlock()
	a.themeObserverMu.Lock()
	a.themeStopped = true
	stop := a.stopThemeObserver
	a.stopThemeObserver = nil
	a.themeObserverMu.Unlock()
	if stop != nil {
		stop()
	}
	a.stopNativeAppearanceWatch()
	if a.panelConfigStop != nil {
		close(a.panelConfigStop)
		a.panelConfigStop = nil
	}
	if a.boardHTTP != nil {
		a.boardHTTP.Stop()
	}
	if a.mainWindow != nil {
		a.saveMainWindowGeom()
	}
	if a.speedTest != nil {
		a.speedTest.Stop("")
	}
	a.sshMgr.CloseAll()
}

func (a *App) scheduleSaveGeom() {
	a.showMu.Lock()
	if !a.shown {
		a.showMu.Unlock()
		return
	}
	if a.resizeSave != nil {
		a.resizeSave.Stop()
	}
	win := a.mainWindow
	a.resizeSave = time.AfterFunc(200*time.Millisecond, func() {
		if win == nil {
			return
		}
		w, h := win.Size()
		x, y := win.Position()
		saveMainWindowBounds(windowBounds{Width: w, Height: h, X: x, Y: y, PositionSet: true})
	})
	a.showMu.Unlock()
}

func (a *App) saveMainWindowGeom() {
	if a.mainWindow == nil {
		return
	}
	w, h := a.mainWindow.Size()
	x, y := a.mainWindow.Position()
	saveMainWindowBounds(windowBounds{Width: w, Height: h, X: x, Y: y, PositionSet: true})
}

// maybeShowMainWindow 等尺寸、运行态和主题初始化完成后显示。
func (a *App) maybeShowMainWindow() {
	a.showMu.Lock()
	if a.shown || a.mainWindow == nil || !a.sized || !a.ready || !a.themeStartupReady {
		a.showMu.Unlock()
		return
	}
	win := a.mainWindow
	a.shown = true
	a.showMu.Unlock()
	// 不在此处 SetMinSize：Wails 的 SetMinSize 内部会读 Size()，启动期
	// impl 未就绪时返回 0x0，会把刚计算的窗口尺寸强制改成最小尺寸
	// （Windows 专属坑，macOS 无此问题）。Min 约束已在创建窗口的
	// WM_GETMINMAXINFO 生效，无需重复设置。
	win.Show()
	win.Focus() // 后台拉起的进程抢不到前台，Show 后补一拍 Focus 确保窗口在前
	a.syncTrafficLights()
}

func (a *App) forceShowMainWindow() bool {
	a.showMu.Lock()
	// Wails 未进入运行态（Run 尚未初始化 impl）时调用窗口 API 会空指针崩溃，
	// 此处直接放弃本轮——稍后的重试或 ApplicationStarted 路径会正常显示窗口。
	if a.mainWindow == nil || !a.ready || !a.themeStartupReady {
		a.showMu.Unlock()
		return false
	}
	win := a.mainWindow
	already := a.shown
	a.shown = true
	a.showMu.Unlock()
	// 兜底改「验证式」：ApplicationStarted 的 Show 可能落在 w.impl 尚未创建的
	// 时间窗内而落空（Wails 的 Show 在 impl==nil 时只补跑 Run() 建出隐藏窗口
	// 就返回，不执行 show）。此处不可见就再 Show，直到窗口真的可见。
	if already && win.IsVisible() {
		return true
	}
	// 同 maybeShowMainWindow：启动期不 SetMinSize，避免 Size()=0x0 时
	// 把计算的窗口尺寸砸成最小尺寸。
	win.Show()
	win.Focus() // 后台拉起的进程抢不到前台，Show 后补一拍 Focus 确保窗口在前
	a.syncTrafficLights()
	return win.IsVisible()
}

// focusFromSecondInstance 第二个实例启动时把主窗带到前台。
// 启动早期（Wails 未进入运行态）调用窗口 API 会空指针崩溃（同
// forceShowMainWindow 的坑），此时放弃聚焦：第一实例正在启动，窗口
// 稍后自然会显示。
func (a *App) focusFromSecondInstance() {
	a.showMu.Lock()
	ready := a.ready
	a.showMu.Unlock()
	if !ready {
		return
	}
	(*System)(a).FocusMainWindow()
}

// syncTrafficLights 将 macOS 红绿灯垂直居中到 WorkspaceRail 顶留白带。
func (a *App) syncTrafficLights() {
	if a.mainWindow == nil {
		return
	}
	macui.InstallCenteredTrafficLights(a.mainWindow, macTrafficLightBand)
}

// markReady 在 ApplicationStarted（Wails 运行态就绪）后标记窗口 API 可安全调用。
func (a *App) markReady() {
	a.showMu.Lock()
	a.ready = true
	a.showMu.Unlock()
}

func (a *App) enforceMinSize() {
	// 窗口尚未显示（启动恢复尺寸阶段）时跳过：Windows 上隐藏窗口的
	// bounds 读取可能返回 0/异常小值，此时强制夹到最小尺寸会把刚从
	// 按屏幕计算的窗口尺寸覆盖掉（macOS 无此问题）。
	a.showMu.Lock()
	shown := a.shown
	a.showMu.Unlock()
	if a.mainWindow == nil || !shown {
		return
	}
	w, h := a.mainWindow.Size()
	nw, nh := w, h
	if nw < windowMinW {
		nw = windowMinW
	}
	if nh < windowMinH {
		nh = windowMinH
	}
	if nw != w || nh != h {
		a.mainWindow.SetMinSize(windowMinW, windowMinH)
		a.mainWindow.SetSize(nw, nh)
	}
}

// fitStartupWindow 使用上次位置选择屏幕，启动时只成功调整一次。
func (a *App) fitStartupWindow() {
	a.showMu.Lock()
	if a.sized || a.mainWindow == nil || a.app == nil || !a.ready {
		a.showMu.Unlock()
		return
	}
	screen := screenForSavedBounds(a.app.Screen.GetAll(), a.app.Screen.GetPrimary(), a.mainBounds, a.mainBoundsOK)
	if !validScreen(screen) {
		a.showMu.Unlock()
		return
	}
	a.sized = true
	a.showMu.Unlock()
	a.fitWindowToScreen(screen)
}

// installMinimalMenu 避免 Wails 默认菜单（View→Reload 会抢走 ⌘R）。
// 必须带 Edit：macOS 无 Edit 菜单时 WebView 收不到 ⌘C/⌘V/⌘A。
// Linux 无边框窗口会把这份菜单画成顶上一条原生菜单栏（Edit），应用内已有标题栏，不装。
func (a *App) installMinimalMenu(app *application.App) {
	if goruntime.GOOS == "linux" {
		return
	}
	m := app.Menu.New()
	if goruntime.GOOS == "darwin" {
		m.AddRole(application.AppMenu)
	}
	m.AddRole(application.EditMenu)
	app.Menu.SetApplicationMenu(m)
}

// restartApp 杀掉当前进程并重新启动应用：
// 先在后台拉起新实例，再 os.Exit(0)。子进程 fork 后由系统接管。
func (a *App) restartApp() {
	localsys.CancelStorageReopen()
	a.endAppSession()
	exe, err := updater.RestartExecutable()
	if err != nil {
		if a.app != nil {
			a.app.Quit()
		}
		return
	}
	switch goruntime.GOOS {
	case "windows":
		// exe 来自 os.Executable（运行时信任来源），不经 shell 直接拉起新实例。
		// 注意：os.StartProcess 在 Windows 要求 ProcAttr.Files 至少 3 个 stdio
		// 句柄（syscall EINVAL），必须用 exec.Cmd.Start，它自动以空设备补齐。
		// 1PANNEL_RESTARTED=1 令新实例先等旧实例退出释放 WebView2 数据目录锁。
		c := exec.Command(exe)
		c.Env = append(os.Environ(), "1PANNEL_RESTARTED=1")
		if err := c.Start(); err == nil {
			_ = c.Process.Release()
		}
	case "darwin":
		bundle := filepath.Clean(filepath.Join(exe, "..", "..", ".."))
		// 路径经环境变量传入，脚本串保持全字面量，杜绝命令拼接
		c := exec.Command("sh", "-c", `sleep 1; open "$RESTART_TARGET"`)
		c.Env = append(os.Environ(), "RESTART_TARGET="+bundle)
		_ = c.Start()
	default:
		c := exec.Command("sh", "-c", `sleep 1; exec "$RESTART_TARGET"`)
		c.Env = append(os.Environ(), "RESTART_TARGET="+exe)
		_ = c.Start()
	}
	os.Exit(0)
}

// ============ 共享辅助 ============

func stringFromUserInfo(m map[string]interface{}, key string) string {
	if m == nil {
		return ""
	}
	v, ok := m[key]
	if !ok || v == nil {
		return ""
	}
	switch t := v.(type) {
	case string:
		return strings.TrimSpace(t)
	default:
		return strings.TrimSpace(fmt.Sprint(t))
	}
}

// rememberOS 把发行版写入本地记录，并通知前端即时换图标
func rememberOS(store *hosticon.Store, host, osRelease string) {
	host = strings.TrimSpace(host)
	osRelease = strings.TrimSpace(osRelease)
	if host == "" || osRelease == "" {
		return
	}
	if store != nil {
		if existing, ok := store.Get(host); ok && existing.OSRelease == osRelease {
			return
		}
		if err := store.Put(host, osRelease); err != nil {
			application.Get().Logger.Warn("保存主机图标失败", "host", host, "error", err)
		}
	}
	application.Get().Event.Emit("host-icon-updated", HostIcon{
		Host:      host,
		OSRelease: osRelease,
	})
}
