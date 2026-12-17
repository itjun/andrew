package notifysubs

// JavaSubscription 主机内按应用匹配，不保存 PID、端口或启动版本。
type JavaSubscription struct {
	Host     string `json:"host"`
	Key      string `json:"key"`
	Name     string `json:"name"`
	Minimum  int    `json:"minimum"`
	Grace    int    `json:"grace"`
	Shortage bool   `json:"shortage"`
	Offline  bool   `json:"offline"`
	Recover  bool   `json:"recover"`
	Restart  bool   `json:"restart"`
	Legacy   string `json:"legacy"`
	Cutover  int64  `json:"cutover"`
}
