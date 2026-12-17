package agentapi

// JavaFrame 同一次成功枚举的所有 JVM。空列表表示没有进程，采集失败则单独记录。
type JavaFrame struct {
	TS        int64         `json:"ts"`
	BootID    string        `json:"bootId"`
	Error     string        `json:"error,omitempty"`
	Processes []JavaProcess `json:"processes"`
}

type JavaProcess struct {
	Key   string   `json:"key"`
	PID   int      `json:"pid"`
	Start string   `json:"start"`
	CPU   *float64 `json:"cpu"`
	RSS   uint64   `json:"rss"`
}
