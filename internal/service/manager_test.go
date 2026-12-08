package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/acpclient"
)

func TestASessionCantStartOnceShutdownBegins(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolving the temporary folder: %v", err)
	}
	folder := filepath.Join(home, "project")
	if err := os.Mkdir(folder, 0o700); err != nil {
		t.Fatalf("creating %s: %v", folder, err)
	}
	config := `{"projects": {"` + folder + `": {"hasTrustDialogAccepted": true}}}`
	if err := os.WriteFile(filepath.Join(home, ".claude.json"), []byte(config), 0o600); err != nil {
		t.Fatalf("writing .claude.json: %v", err)
	}
	missing := filepath.Join(home, "missing")
	m := NewManager(Config{Dir: filepath.Join(home, "service"), Home: home, Adapter: missing, Claude: missing})

	m.Shutdown()
	id, err := m.Start(context.Background(), folder)

	if err == nil || !strings.Contains(err.Error(), "shutting down") {
		t.Errorf("Start after Shutdown returned %q and %v, want an error saying the service is shutting down", id, err)
	}
	if got := m.List(); len(got) != 0 {
		t.Errorf("the manager lists %+v, want no session", got)
	}
}

func TestAPermissionRequestIsWithdrawnWhenTheConnectionToTheAdapterCloses(t *testing.T) {
	h := newHarness(t)
	h.working()
	ctx, cancel := context.WithCancelCause(context.Background())
	results := make(chan bool, 1)
	go func() {
		_, cancelled := (&handler{session: h.s}).RequestPermission(ctx, acpclient.Permission{
			ToolCall: "call_1",
			Title:    "Run call_1",
			Options:  []acpclient.Option{{ID: "allow", Name: "Allow once", Kind: "allow_once"}},
		})
		results <- cancelled
	}()
	h.waitFor(func() bool { return len(h.s.Approvals()) == 1 }, "the request to wait")

	cancel(errors.New("peer connection closed"))

	select {
	case cancelled := <-results:
		if !cancelled {
			t.Error("RequestPermission answered an option, want cancelled")
		}
	case <-time.After(waitLimit):
		t.Fatal("RequestPermission never returned after the connection closed")
	}
	if got := h.s.Approvals(); len(got) != 0 {
		t.Errorf("the waiting requests are %+v, want none", got)
	}
}

func TestAPermissionRequestTheAdapterCancelsGoesBackToWorking(t *testing.T) {
	h := newHarness(t)
	h.working()
	ctx, cancel := context.WithCancel(context.Background())
	results := make(chan bool, 1)
	go func() {
		_, cancelled := (&handler{session: h.s}).RequestPermission(ctx, acpclient.Permission{
			ToolCall: "call_1",
			Title:    "Run call_1",
			Options:  []acpclient.Option{{ID: "allow", Name: "Allow once", Kind: "allow_once"}},
		})
		results <- cancelled
	}()
	h.waitFor(func() bool { return len(h.s.Approvals()) == 1 }, "the request to wait")

	cancel()

	select {
	case <-results:
	case <-time.After(waitLimit):
		t.Fatal("RequestPermission never returned after its request was cancelled")
	}
	if got := h.s.State(); got != StateWorking {
		t.Errorf("state is %q, want %q", got, StateWorking)
	}
}

func writePastTranscript(t *testing.T, dir string, lines ...string) string {
	t.Helper()
	return writeTranscriptAt(t, dir, "s-past", fixedClock(), lines...)
}

func writeTranscriptAt(t *testing.T, dir, id string, created time.Time, lines ...string) string {
	t.Helper()
	path := TranscriptPath(dir, id)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatalf("creating the session folder: %v", err)
	}
	header, err := json.Marshal(Header{Session: id, Folder: "/work/project", Created: created})
	if err != nil {
		t.Fatalf("encoding the header: %v", err)
	}
	content := string(header) + "\n" + strings.Join(lines, "\n") + "\n"
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("writing the transcript: %v", err)
	}
	return path
}

func eventLine(t *testing.T, e Event) string {
	t.Helper()
	e.Session = "s-past"
	e.Time = fixedClock()
	line, err := json.Marshal(e)
	if err != nil {
		t.Fatalf("encoding %+v: %v", e, err)
	}
	return string(line)
}

func TestASessionWithADamagedLineIsStillListedAfterARestart(t *testing.T) {
	dir := t.TempDir()
	writePastTranscript(t, dir,
		eventLine(t, Event{Seq: 1, Kind: KindState, State: StateStarting}),
		`{"seq": 2, "kind": "reply", "text": "cut`,
		eventLine(t, Event{Seq: 3, Kind: KindState, State: StateStopped}),
	)
	m := NewManager(Config{Dir: dir, Now: fixedClock})

	m.Restore()

	got := m.List()
	if len(got) != 1 || got[0].Session != "s-past" || got[0].State != StateStopped || got[0].LastSeq != 3 {
		t.Errorf("the manager lists %+v, want s-past stopped at event 3", got)
	}
}

func TestAPastSessionsEventsAreReadWhenAClientSubscribes(t *testing.T) {
	dir := t.TempDir()
	path := writePastTranscript(t, dir,
		eventLine(t, Event{Seq: 1, Kind: KindState, State: StateStarting}),
		eventLine(t, Event{Seq: 2, Kind: KindReply, Text: "before"}),
		eventLine(t, Event{Seq: 3, Kind: KindState, State: StateStopped}),
	)
	m := NewManager(Config{Dir: dir, Now: fixedClock})
	m.Restore()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading the transcript: %v", err)
	}
	if err := os.WriteFile(path, bytes.Replace(data, []byte(`"before"`), []byte(`"after!"`), 1), 0o600); err != nil {
		t.Fatalf("rewriting the transcript: %v", err)
	}

	o := NewOutbox()
	t.Cleanup(o.Close)
	if err := m.Subscribe(o, "s-past", 0, func(int64) []byte { return nil }); err != nil {
		t.Fatalf("Subscribe returned %v, want no error", err)
	}

	var frames []string
	for range 3 {
		ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
		frame, err := o.Next(ctx)
		cancel()
		if err != nil {
			t.Fatalf("after %d frames, Next returned %v", len(frames), err)
		}
		frames = append(frames, string(frame))
	}
	if !strings.Contains(frames[1], `"after!"`) {
		t.Errorf("the second event replayed is %s, want the reply as the file holds it when subscribing", frames[1])
	}
}

func TestSubscribingToAPastSessionWithADamagedLineIsAnError(t *testing.T) {
	dir := t.TempDir()
	writePastTranscript(t, dir,
		eventLine(t, Event{Seq: 1, Kind: KindState, State: StateStarting}),
		`{"seq": 2, "kind": "reply", "text": "cut`,
		eventLine(t, Event{Seq: 3, Kind: KindState, State: StateStopped}),
	)
	m := NewManager(Config{Dir: dir, Now: fixedClock})
	m.Restore()

	o := NewOutbox()
	t.Cleanup(o.Close)
	err := m.Subscribe(o, "s-past", 0, func(int64) []byte { return nil })

	if err == nil || !strings.Contains(err.Error(), "transcript") {
		t.Errorf("Subscribe returned %v, want an error saying the transcript couldn't be read", err)
	}
}

func TestAFileAmongTheSessionsIsSkippedOnRestart(t *testing.T) {
	dir := t.TempDir()
	writePastTranscript(t, dir, eventLine(t, Event{Seq: 1, Kind: KindState, State: StateStopped}))
	if err := os.WriteFile(filepath.Join(dir, "sessions", ".DS_Store"), []byte("finder"), 0o600); err != nil {
		t.Fatalf("writing .DS_Store: %v", err)
	}
	var logged strings.Builder
	m := NewManager(Config{Dir: dir, Now: fixedClock, Log: log.New(&logged, "", 0)})

	m.Restore()

	if logged.Len() != 0 {
		t.Errorf("restoring logged %q, want nothing", logged.String())
	}
	if got := m.List(); len(got) != 1 {
		t.Errorf("the manager lists %+v, want s-past alone", got)
	}
}

func TestSubscribingToAPastSessionHoldsNothingAfterItsReplay(t *testing.T) {
	const replies = 2000
	lines := []string{eventLine(t, Event{Seq: 1, Kind: KindState, State: StateStarting})}
	for i := range replies {
		lines = append(lines, eventLine(t, Event{Seq: int64(i + 2), Kind: KindReply, Text: strings.Repeat("x", 1000)}))
	}
	lines = append(lines, eventLine(t, Event{Seq: replies + 2, Kind: KindState, State: StateStopped}))
	dir := t.TempDir()
	path := writePastTranscript(t, dir, lines...)
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("reading the transcript's size: %v", err)
	}
	m := NewManager(Config{Dir: dir, Now: fixedClock})
	m.Restore()
	o := NewOutbox()
	t.Cleanup(o.Close)
	goroutines := runtime.NumGoroutine()
	heap := heapInUse()

	for range 20 {
		if err := m.Subscribe(o, "s-past", 0, func(int64) []byte { return nil }); err != nil {
			t.Fatalf("Subscribe returned %v, want no error", err)
		}
		for range replies + 2 {
			ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
			_, err := o.Next(ctx)
			cancel()
			if err != nil {
				t.Fatalf("the replay ended early: %v", err)
			}
		}
	}

	if grew := runtime.NumGoroutine() - goroutines; grew >= 5 {
		t.Errorf("20 subscriptions to a past session left %d more goroutines running, want fewer than 5", grew)
	}
	if grew := int64(heapInUse()) - int64(heap); grew > info.Size() {
		t.Errorf("20 subscriptions to a past session of %d bytes left %d more bytes in use, want less than one copy", info.Size(), grew)
	}
}

func heapInUse() uint64 {
	runtime.GC()
	var stats runtime.MemStats
	runtime.ReadMemStats(&stats)
	return stats.HeapAlloc
}

func TestShutdownWaitsForAFailedSessionsProcessGroupToEnd(t *testing.T) {
	dir := t.TempDir()
	childFile := filepath.Join(dir, "child.pid")
	g := &adapterGroup{}
	script := `(trap '' TERM; sleep 30) & echo $! > '` + childFile + `'; exit 3`
	p, err := g.start("s-1", "/bin/sh", []string{"-c", script}, dir, nil, log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatalf("start returned %v, want no error", err)
	}
	_ = p.stdin.Close() // the adapter reads nothing here
	go func() { _, _ = io.Copy(io.Discard, p.stdout) }()
	<-p.exited
	child := readPID(t, childFile)
	t.Cleanup(func() { _ = syscall.Kill(child, syscall.SIGKILL) }) // the test's own leftover
	go p.endGroup()
	m := NewManager(Config{Dir: dir, Now: fixedClock})
	l := NewEventLog("s-1", nil, fixedClock)
	m.sessions["s-1"] = &entry{session: endedSession("s-1", dir, StateFailed, l), log: l, adapter: g}

	m.Shutdown()

	if running(child) {
		t.Errorf("Shutdown returned while process %d of the failed session's group still ran", child)
	}
}

// running reports whether pid is a process that hasn't ended, counting a
// zombie as ended.
func running(pid int) bool {
	if syscall.Kill(pid, 0) != nil {
		return false
	}
	out, err := exec.Command("ps", "-o", "stat=", "-p", strconv.Itoa(pid)).Output()
	stat := strings.TrimSpace(string(out))
	if err != nil && stat == "" {
		return syscall.Kill(pid, 0) == nil
	}
	return !strings.HasPrefix(stat, "Z")
}

func readPID(t *testing.T, path string) int {
	t.Helper()
	deadline := time.Now().Add(waitLimit)
	for {
		data, err := os.ReadFile(path)
		if err == nil {
			if pid, err := strconv.Atoi(strings.TrimSpace(string(data))); err == nil {
				return pid
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("no process identifier in %s", path)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestShutdownWaitsForAClaudeCheckToBeStopped(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolving the temporary folder: %v", err)
	}
	folder := filepath.Join(home, "project")
	if err := os.Mkdir(folder, 0o700); err != nil {
		t.Fatalf("creating %s: %v", folder, err)
	}
	config := `{"projects": {"` + folder + `": {"hasTrustDialogAccepted": true}}}`
	if err := os.WriteFile(filepath.Join(home, ".claude.json"), []byte(config), 0o600); err != nil {
		t.Fatalf("writing .claude.json: %v", err)
	}
	pidFile := filepath.Join(home, "claude.pid")
	holderFile := filepath.Join(home, "holder.pid")
	claude := filepath.Join(home, "claude")
	script := "#!/bin/sh\n" +
		"perl -e 'setpgrp(0, 0); open(my $f, \">\", $ARGV[0]) or die; print $f $$; close($f); sleep 30' '" + holderFile + "' &\n" +
		"echo $$ > '" + pidFile + "'\nsleep 30\n"
	if err := os.WriteFile(claude, []byte(script), 0o700); err != nil {
		t.Fatalf("writing the slow claude: %v", err)
	}
	var logged lockedBuffer
	m := NewManager(Config{Dir: filepath.Join(home, "service"), Home: home, Adapter: filepath.Join(home, "missing"), Claude: claude, Log: log.New(&logged, "", 0)})
	id, err := m.Start(context.Background(), folder)
	if err != nil {
		t.Fatalf("Start returned %v, want no error", err)
	}
	check := readPID(t, pidFile)
	holder := readPID(t, holderFile)
	t.Cleanup(func() {
		_ = syscall.Kill(check, syscall.SIGKILL)  // the test's own leftover
		_ = syscall.Kill(holder, syscall.SIGKILL) // the process keeping the check's output open
	})

	m.Shutdown()

	if running(check) {
		t.Errorf("Shutdown returned while the claude check, process %d, was still there", check)
	}
	if want := id + ": failed:"; !strings.Contains(logged.String(), want) {
		t.Errorf("Shutdown returned before the session's start ended: the log has no %q line, only %q", want, logged.String())
	}
}

func TestSessionsAreListedNewestFirstWithTiesByIdentifier(t *testing.T) {
	dir := t.TempDir()
	stopped := eventLine(t, Event{Seq: 1, Kind: KindState, State: StateStopped})
	earlier := fixedClock().Add(-time.Hour)
	writeTranscriptAt(t, dir, "s-b", earlier, stopped)
	for _, id := range []string{"s-g", "s-c", "s-f", "s-a", "s-e", "s-d"} {
		writeTranscriptAt(t, dir, id, fixedClock(), stopped)
	}
	m := NewManager(Config{Dir: dir, Now: fixedClock})
	m.Restore()

	want := []string{"s-a", "s-c", "s-d", "s-e", "s-f", "s-g", "s-b"}

	for range 50 {
		var got []string
		for _, info := range m.List() {
			got = append(got, info.Session)
		}
		if !slices.Equal(got, want) {
			t.Fatalf("the sessions are listed as %v, want %v", got, want)
		}
	}
}

type lockedBuffer struct {
	mu  sync.Mutex
	buf strings.Builder
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}
