package app

import (
	"runtime"
	"sync"
	"time"

	"andrew/internal/localsys"
	"andrew/internal/macui"
	"andrew/internal/winui"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

var alertKeepaliveOnce sync.Once

const alertPollTickInterval = 5 * time.Second

// shouldQuit：⌘Q / 应用菜单「退出」直接结束进程；只有点窗口 x 才挂到菜单栏。
func (a *App) shouldQuit() bool {
	localsys.CancelStorageReopen()
	return true
}

// hideToBackground 隐藏主窗，不销毁 WebView，前端轮询与看板 HTTP 继续跑。
// macOS：切到 Accessory，Dock / Cmd-Tab 不显示，菜单栏 extra 保留。
// Windows：从任务栏拿掉，只留右下角托盘；右键「退出应用」才真正退出。
func (a *App) hideToBackground() {
	localsys.CancelStorageReopen()
	if a.mainWindow != nil {
		a.mainWindow.Hide()
		winui.SetHiddenOnTaskbar(a.mainWindow, true)
	}
	macui.SetDockIconVisible(false)
}

func (a *App) quitForReal() {
	localsys.CancelStorageReopen()
	if a.app != nil {
		a.app.Quit()
	}
}

func (a *App) interceptMainWindowClose(win *application.WebviewWindow) {
	if win == nil {
		return
	}
	// RegisterHook 先于默认 WindowClosing 监听（那会真正关掉窗口）。
	// Hide+Cancel 后 WebView 仍在，告警轮询 / 系统通知 / 企微不受影响。
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		a.hideToBackground()
		e.Cancel()
	})
}

func (a *App) installBackgroundTray(app *application.App) {
	if app == nil {
		return
	}
	tray := app.SystemTray.New()
	tray.SetIconPosition(application.NSImageOnly)
	if runtime.GOOS == "darwin" {
		// template：透明底 + 黑色字形，菜单栏按系统色着色，不要应用图标那块白底。
		tray.SetTemplateIcon(a.resources.SystrayTemplate)
	} else {
		tray.SetIcon(a.resources.SystrayColor)
	}
	tray.SetTooltip("Andrew")

	menu := app.Menu.New()
	menu.Add("显示窗口").OnClick(func(*application.Context) {
		(*System)(a).FocusMainWindow()
	})
	menu.AddSeparator()
	checkUpdate := menu.Add("检查更新")
	checkUpdate.OnClick(func(*application.Context) {
		checkUpdate.SetEnabled(false).SetLabel("正在检查更新…")
		go func() {
			defer func() {
				checkUpdate.SetLabel("检查更新").SetEnabled(true)
			}()
			a.checkUpdateFromTray()
		}()
	})
	menu.AddSeparator()
	menu.Add("重新启动").OnClick(func(*application.Context) {
		a.restartApp()
	})
	menu.Add("退出应用").OnClick(func(*application.Context) {
		a.quitForReal()
	})
	tray.SetMenu(menu)
	showMain := func() {
		(*System)(a).FocusMainWindow()
	}
	// Windows 托盘原生有 WM_LBUTTONDBLCLK；macOS 状态栏只有单击，自己认第二下。
	tray.OnDoubleClick(showMain)
	if runtime.GOOS == "darwin" {
		var lastClick time.Time
		tray.OnClick(func() {
			now := time.Now()
			if !lastClick.IsZero() && now.Sub(lastClick) < 500*time.Millisecond {
				lastClick = time.Time{}
				showMain()
				return
			}
			lastClick = now
		})
	}
	tray.OnRightClick(func() {
		tray.OpenMenu()
	})
}

// startAlertPollKeepalive 定时唤醒前端告警轮询。
// 窗口隐藏后部分 WebView 会节流 setInterval，这条事件补一拍。
func (a *App) startAlertPollKeepalive() {
	alertKeepaliveOnce.Do(func() {
		go func() {
			t := time.NewTicker(alertPollTickInterval)
			defer t.Stop()
			for range t.C {
				app := a.app
				if app == nil {
					continue
				}
				app.Event.Emit("alert-poll-tick", nil)
			}
		}()
	})
}
