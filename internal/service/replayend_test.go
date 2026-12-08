package service

import (
	"encoding/json"
	"sync"
	"testing"
)

func TestTheReplayEndsExactlyAtLastSeqWhileEventsAreAppended(t *testing.T) {
	for range 50 {
		l := NewEventLog("s-1", nil, fixedClock)
		for range 30 {
			if _, err := l.Append(reply("x")); err != nil {
				t.Fatalf("Append returned %v, want no error", err)
			}
		}
		stop := make(chan struct{})
		var appending sync.WaitGroup
		appending.Add(1)
		go func() {
			defer appending.Done()
			for {
				select {
				case <-stop:
					return
				default:
					_, _ = l.Append(reply("y")) // the log has no recorder, so it never fails
				}
			}
		}()

		o := NewOutbox()
		var last int64
		const after = 10
		l.SubscribeFrom(o, after, func(lastSeq int64) []byte {
			last = lastSeq
			data, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "result": map[string]any{"lastSeq": lastSeq}})
			if err != nil {
				t.Errorf("encoding the response: %v", err)
			}
			return data
		})
		close(stop)
		appending.Wait()

		o.mu.Lock()
		frames := append([]queued(nil), o.frames...)
		o.mu.Unlock()
		replayed := 0
		for _, q := range frames[1:] {
			if q.event {
				break
			}
			replayed++
		}
		if int64(replayed) != last-after {
			t.Fatalf("%d event frames were queued before any live one, want lastSeq %d less %d", replayed, last, after)
		}
	}
}
