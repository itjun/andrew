package app

// macOS 的 Dock 和 Finder 共用包内的 icons.icns，避免运行时 PNG 覆盖系统图标。
func appIcon(_ []byte) []byte { return nil }
