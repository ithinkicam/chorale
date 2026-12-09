package termtest

import (
	"time"
)

// WaitForWithin waits until ok accepts the screen's text, and fails the test with what
// if it never does within limit.
func (mt *ModelTerm) WaitForWithin(limit time.Duration, what string, ok func(screen string) bool) {
	mt.t.Helper()
	deadline := time.Now().Add(limit)
	for {
		text := mt.Text()
		if ok(text) {
			return
		}
		if time.Now().After(deadline) {
			mt.t.Fatalf("timed out after %v waiting for %s. The screen shows:\n%s", limit, what, text)
		}
		time.Sleep(pollInterval)
	}
}
