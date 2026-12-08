package service

import "testing"

func TestAFailedSessionsMessageIsStrippedOfControlCharacters(t *testing.T) {
	h := newHarness(t)
	h.ready()

	h.s.Fail("Claude Code stopped\x1b]52;c;eA==\a: it said \x1b[2Jno")

	var failed Event
	for _, e := range h.sink.all() {
		if e.Kind == KindState && e.State == StateFailed {
			failed = e
		}
	}
	if want := "Claude Code stopped: it said no"; failed.Message != want {
		t.Errorf("the failed state's message is %q, want %q", failed.Message, want)
	}
}
