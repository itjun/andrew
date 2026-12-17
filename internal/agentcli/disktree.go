package agentcli

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"andrew/internal/monitor"
)

// ScanDiskTree 不自动重试，避免断流后重复扫描或把两轮进度混在一起。
func (c *Client) ScanDiskTree(ctx context.Context, root string, depth, children int, emit func(monitor.DiskTreeProgress)) (monitor.DiskTreeResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 130*time.Second)
	defer cancel()
	var result monitor.DiskTreeResult
	params := url.Values{"root": {root}, "maxDepth": {strconv.Itoa(depth)}, "maxChildren": {strconv.Itoa(children)}, "stream": {"1"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://agent/collect/disk-tree?"+params.Encode(), nil)
	if err != nil {
		return result, err
	}
	token, err := c.getToken(ctx)
	if err != nil {
		return result, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	err = c.readResponse(req, func(resp *http.Response) error {
		// 旧版 Agent 忽略 stream 参数，仍返回普通 JSON。
		isStream := strings.HasPrefix(resp.Header.Get("Content-Type"), "application/x-ndjson")
		lines := bufio.NewScanner(resp.Body)
		lines.Buffer(make([]byte, 64<<10), 32<<20)
		for lines.Scan() {
			if err := ctx.Err(); err != nil {
				return err
			}
			if !isStream {
				if err := json.Unmarshal(lines.Bytes(), &result); err != nil {
					return err
				}
				break
			}
			var frame monitor.DiskTreeFrame
			if err := json.Unmarshal(lines.Bytes(), &frame); err != nil {
				return err
			}
			if frame.Result != nil {
				result = *frame.Result
				break
			}
			if frame.Progress == nil || frame.Progress.Root.Path != root {
				return fmt.Errorf("%w: 目录进度无效", ErrAgentResponse)
			}
			emit(*frame.Progress)
		}
		if err := lines.Err(); err != nil {
			return c.stageError("读取磁盘扫描进度", err)
		}
		if !result.Root.IsDir || result.Root.Path != root {
			return fmt.Errorf("%w: 未收到完整的磁盘扫描结果", ErrAgentResponse)
		}
		return nil
	})
	if err != nil {
		return monitor.DiskTreeResult{}, err
	}
	return result, nil
}
