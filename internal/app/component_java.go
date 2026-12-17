package app

import (
	"context"
	"net/url"
	"strconv"

	"andrew/internal/agentapi"
)

func (s *AppStore) JavaFrames(host, key string, seconds int) ([]agentapi.JavaFrame, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return nil, err
	}
	var frames []agentapi.JavaFrame
	q := url.Values{"seconds": {strconv.Itoa(seconds)}, "key": {key}}
	err = cli.GetJSON(context.Background(), "/components/java?"+q.Encode(), &frames, true)
	return frames, err
}
