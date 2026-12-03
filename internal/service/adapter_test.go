package service

import (
	"bytes"
	"io"
	"log"
	"strings"
	"sync"
	"testing"
	"time"
)

type syncLog struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *syncLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *syncLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

func TestAnExitIsNoticedWhileAGrandchildHoldsStandardError(t *testing.T) {
	logged := &syncLog{}
	g := &adapterGroup{}
	p, err := g.start("s-1", "/bin/sh", []string{"-c", "echo adapter going down >&2; sleep 30 & exit 3"}, t.TempDir(), nil, log.New(logged, "", 0))
	if err != nil {
		t.Fatalf("start returned %v, want no error", err)
	}
	t.Cleanup(g.stop)
	_ = p.stdin.Close()                                  // the adapter reads nothing here
	go func() { _, _ = io.Copy(io.Discard, p.stdout) }() // drained so the adapter never blocks

	select {
	case <-p.exited:
	case <-time.After(2 * time.Second):
		t.Fatal("the adapter's exit was not noticed while its child held standard error open")
	}
	message, asked := p.exitMessage()
	if asked || message != "Claude Code stopped unexpectedly with exit code 3." {
		t.Errorf("the exit is described as %q (asked %v), want Claude Code stopped unexpectedly with exit code 3.", message, asked)
	}
	deadline := time.Now().Add(waitLimit)
	for !strings.Contains(logged.String(), "s-1: adapter: adapter going down") {
		if time.Now().After(deadline) {
			t.Fatalf("the log holds %q, want the adapter's standard error", logged.String())
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestALineLongerThanTheLogLimitLeavesStandardErrorOpen(t *testing.T) {
	logged := &syncLog{}
	g := &adapterGroup{}
	script := `head -c 2000000 /dev/zero | tr '\0' x >&2; echo >&2; echo still writing >&2; exit 4`
	p, err := g.start("s-1", "/bin/sh", []string{"-c", script}, t.TempDir(), nil, log.New(logged, "", 0))
	if err != nil {
		t.Fatalf("start returned %v, want no error", err)
	}
	t.Cleanup(g.stop)
	_ = p.stdin.Close()                                  // the adapter reads nothing here
	go func() { _, _ = io.Copy(io.Discard, p.stdout) }() // drained so the adapter never blocks

	select {
	case <-p.exited:
	case <-time.After(waitLimit):
		t.Fatal("the adapter never exited")
	}
	if message, _ := p.exitMessage(); message != "Claude Code stopped unexpectedly with exit code 4." {
		t.Errorf("the adapter ended %q, want exit code 4 after writing everything", message)
	}
}
