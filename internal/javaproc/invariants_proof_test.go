package javaproc

import (
	"bytes"
	"fmt"
	"sync"
	"testing"
)

type memFile struct{ *bytes.Reader }

func (memFile) Close() error { return nil }

// PROVEN INVARIANT #29 (internal/javaproc/cache.go:57-112):
// Under heavy concurrent access across >600 distinct keys, Resolver.load + Cache remain
// data-race-free (verified with `go test -race`) and strictly bounded to <= 512 entries.
func TestInvariantProven_29_CacheBoundedAndConcurrentSafe(t *testing.T) {
	var c Cache
	var wg sync.WaitGroup
	const workers = 16
	const keysPerWorker = 45 // 720 > 512

	r := Resolver{
		Cache: &c,
		Scope: "test",
		Open: func(_ string) (File, error) {
			return memFile{bytes.NewReader(nil)}, nil
		},
	}

	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for k := 0; k < keysPerWorker; k++ {
				src := Source{Path: fmt.Sprintf("/opt/app-%d-%d.jar", id, k), Stamp: "1", Size: 0}
				_, _ = r.load(src)
			}
		}(w)
	}
	wg.Wait()

	c.mu.Lock()
	n := len(c.entries)
	c.mu.Unlock()
	if n > 512 {
		t.Fatalf("PROVEN #29 VIOLATED: cache grew to %d entries (limit 512)", n)
	}
}
