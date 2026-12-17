package monitor

// DiskTreeNode 远程磁盘扇形用的目录树节点。
type DiskTreeNode struct {
	Name        string         `json:"name"`
	Path        string         `json:"path"`
	Size        uint64         `json:"size"`
	IsDir       bool           `json:"isDir"`
	IsAggregate bool           `json:"isAggregate,omitempty"`
	Children    []DiskTreeNode `json:"children,omitempty"`
}

// DiskTreeResult 远程挂载点目录树扫描结果。
type DiskTreeResult struct {
	Root         DiskTreeNode `json:"root"`
	Incomplete   bool         `json:"incomplete"`
	Message      string       `json:"message,omitempty"`
	ScannedFiles *int         `json:"scannedFiles,omitempty"`
	ElapsedMs    int64        `json:"elapsedMs"`
}

// DiskTreeProgress 仅发送图表能展示的层级，完成时另发完整结果。
type DiskTreeProgress struct {
	Root        DiskTreeNode `json:"root"`
	Files       int          `json:"files"`
	CurrentPath string       `json:"currentPath"`
}

// DiskTreeFrame 流式响应以独立的 result 帧结束，断流不能视为扫描完成。
type DiskTreeFrame struct {
	Progress *DiskTreeProgress `json:"progress,omitempty"`
	Result   *DiskTreeResult   `json:"result,omitempty"`
}
