package app

import (
	"andrew/internal/monitor"
)

func (s *LocalSys) Crons() ([]monitor.Cron, error) { return monitor.LocalCrons() }
