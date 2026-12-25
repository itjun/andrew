package monitor

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strings"

	"howett.net/plist"
)

func launchTasks(current *user.User) ([]Cron, error) {
	rows := []Cron{}
	for _, dir := range []string{filepath.Join(current.HomeDir, "Library/LaunchAgents"), "/Library/LaunchAgents", "/Library/LaunchDaemons", "/System/Library/LaunchAgents", "/System/Library/LaunchDaemons"} {
		entries, err := os.ReadDir(dir)
		if os.IsNotExist(err) || os.IsPermission(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		owner := current.Username
		if filepath.Base(dir) == "LaunchDaemons" {
			owner = "root"
		}
		for _, entry := range entries {
			if !entry.Type().IsRegular() || filepath.Ext(entry.Name()) != ".plist" {
				continue
			}
			path := filepath.Join(dir, entry.Name())
			data, err := os.ReadFile(path)
			if os.IsPermission(err) || os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return nil, err
			}
			rows = append(rows, parseLaunchTask(data, path, owner)...)
		}
	}
	return rows, nil
}

func parseLaunchTask(data []byte, path, owner string) []Cron {
	var job struct {
		Program, Label, UserName string
		ProgramArguments         []string
		StartInterval            int
		StartCalendarInterval    any
	}
	if _, err := plist.Unmarshal(data, &job); err != nil {
		return nil
	}
	if job.UserName != "" {
		owner = job.UserName
	}
	command := strings.Join(job.ProgramArguments, " ")
	if command == "" {
		command = job.Program
	}
	if command == "" {
		command = job.Label
	}
	task := Cron{Source: "launchd", Path: path, User: owner, Line: command}
	var rows []Cron
	if job.StartInterval > 0 {
		task.Schedule = fmt.Sprintf("StartInterval = %d", job.StartInterval)
		seconds := job.StartInterval
		switch {
		case seconds%3600 == 0:
			task.Description = fmt.Sprintf("每 %d 小时执行", seconds/3600)
		case seconds%60 == 0:
			task.Description = fmt.Sprintf("每 %d 分钟执行", seconds/60)
		default:
			task.Description = fmt.Sprintf("每 %d 秒执行", seconds)
		}
		rows = append(rows, task)
	}
	calendars, isArray := job.StartCalendarInterval.([]any)
	if !isArray {
		calendars = []any{job.StartCalendarInterval}
	}
	for _, calendar := range calendars {
		values, isDict := calendar.(map[string]any)
		if !isDict {
			continue
		}
		// 未指定的日历字段为通配符，按五段时间表达式展示。
		fields := []string{"*", "*", "*", "*", "*"}
		for i, key := range []string{"Minute", "Hour", "Day", "Month", "Weekday"} {
			if value, exists := values[key]; exists {
				fields[i] = fmt.Sprint(value)
			}
		}
		task.Schedule = strings.Join(fields, " ")
		task.Description = ""
		rows = append(rows, task)
	}
	return rows
}

func windowsTasks(ctx context.Context) ([]Cron, error) {
	const script = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$rows = foreach ($task in Get-ScheduledTask) {
  $actions = foreach ($action in $task.Actions) { "$($action.Execute) $($action.Arguments)".Trim() }
  foreach ($trigger in $task.Triggers) {
    [pscustomobject]@{
      source='windows'
      path=$task.TaskPath + $task.TaskName
      user=[string]$task.Principal.UserId
      schedule=$trigger.CimClass.CimClassName -replace '^MSFT_Task',''
      description=(@($task.State.ToString(),$trigger.StartBoundary,$trigger.Repetition.Interval) -ne $null) -join ' '
      line=$actions -join '; '
    }
  }
}
ConvertTo-Json -InputObject @($rows) -Compress`
	out, err := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script).Output()
	if err != nil {
		return nil, fmt.Errorf("读取 Windows 任务计划程序失败：%w", err)
	}
	var rows []Cron
	if err := json.Unmarshal(out, &rows); err != nil {
		return nil, err
	}
	return rows, nil
}
