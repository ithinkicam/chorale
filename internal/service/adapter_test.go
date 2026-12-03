package service

import (
	"bytes"
	"io"
	"log"
	"os"
	"path/filepath"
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
	deadline := time.Now().Add(waitLimit)
	for !strings.Contains(logged.String(), "s-1: adapter: still writing") {
		if time.Now().After(deadline) {
			t.Fatalf("the log holds %d bytes ending %q, want the line after the long one", len(logged.String()), tail(logged.String()))
		}
		time.Sleep(10 * time.Millisecond)
	}
	for _, line := range strings.Split(logged.String(), "\n") {
		if len(line) > maxLogLine+200 {
			t.Errorf("the log holds a line of %d bytes, want the long line cut to about %d", len(line), maxLogLine)
		}
	}
}

func tail(s string) string {
	if len(s) > 200 {
		return s[len(s)-200:]
	}
	return s
}

func TestAnAdaptersGroupIsListedUntilItHasEnded(t *testing.T) {
	g := &adapterGroup{}
	script := `trap '' TERM; (trap '' TERM; sleep 30) & echo ready; exit 0`
	p, err := g.start("s-1", "/bin/sh", []string{"-c", script}, t.TempDir(), nil, log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatalf("start returned %v, want no error", err)
	}
	t.Cleanup(g.stop)
	_ = p.stdin.Close() // the adapter reads nothing here
	go func() { _, _ = io.Copy(io.Discard, p.stdout) }()
	select {
	case <-p.exited:
	case <-time.After(waitLimit):
		t.Fatal("the adapter never exited")
	}
	ended := make(chan struct{})
	go func() {
		defer close(ended)
		p.endGroup()
	}()

	time.Sleep(500 * time.Millisecond)
	if got := g.pid(); got != p.cmd.Process.Pid {
		t.Errorf("while its group was still ending, the adapter was listed as %d, want %d", got, p.cmd.Process.Pid)
	}
	select {
	case <-ended:
	case <-time.After(StopGrace + waitLimit):
		t.Fatal("endGroup never finished")
	}
	if got := g.pid(); got != 0 {
		t.Errorf("after its group ended, the adapter was listed as %d, want 0", got)
	}
}

func TestEndingAGroupTwiceSignalsItOnce(t *testing.T) {
	dir := t.TempDir()
	terms := filepath.Join(dir, "terms")
	ready := filepath.Join(dir, "ready")
	g := &adapterGroup{}
	script := `(trap 'echo term >> '"'` + terms + `'" TERM; touch '` + ready + `'; while :; do sleep 0.05; done) & exit 0`
	p, err := g.start("s-1", "/bin/sh", []string{"-c", script}, dir, nil, log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatalf("start returned %v, want no error", err)
	}
	_ = p.stdin.Close() // the adapter reads nothing here
	go func() { _, _ = io.Copy(io.Discard, p.stdout) }()
	<-p.exited
	deadline := time.Now().Add(waitLimit)
	for _, err := os.Stat(ready); err != nil; _, err = os.Stat(ready) {
		if time.Now().After(deadline) {
			t.Fatal("the child never started")
		}
		time.Sleep(10 * time.Millisecond)
	}

	first := make(chan struct{})
	go func() {
		defer close(first)
		p.endGroup()
	}()
	time.Sleep(300 * time.Millisecond)
	p.endGroup()
	<-first

	data, err := os.ReadFile(terms)
	if err != nil {
		t.Fatalf("reading the SIGTERMs the child received: %v", err)
	}
	if n := strings.Count(string(data), "term"); n != 1 {
		t.Errorf("the child received SIGTERM %d times, want once", n)
	}
}
