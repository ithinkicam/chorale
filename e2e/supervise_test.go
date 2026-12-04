package e2e

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/service"
)

const childScript = `{"new_session": [{"child_ignoring_term": {}}]}`

// alive reports whether pid is a process that hasn't ended, counting a
// zombie as ended.
func alive(pid int) bool {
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

func waitGone(t *testing.T, within time.Duration, pids ...int) {
	t.Helper()
	deadline := time.Now().Add(within)
	for _, pid := range pids {
		for alive(pid) {
			if time.Now().After(deadline) {
				t.Fatalf("process %d is still running after %v", pid, within)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
}

func agentAndChild(t *testing.T, env *serviceEnv) (int, int) {
	t.Helper()
	rec := readRecord(t, env)
	if len(rec.Children) != 1 {
		t.Fatalf("the fake agent started %d children, want 1", len(rec.Children))
	}
	if !alive(rec.PID) || !alive(rec.Children[0].PID) {
		t.Fatalf("the fake agent %d or its child %d isn't running", rec.PID, rec.Children[0].PID)
	}
	return rec.PID, rec.Children[0].PID
}

func waitForStateWithin(t *testing.T, c *api.Client, want service.State, within time.Duration) service.Event {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), within)
	defer cancel()
	for {
		e, err := c.Next(ctx)
		if err != nil {
			t.Fatalf("no state %q within %v: %v", want, within, err)
		}
		if e.Kind == service.KindState && e.State == want {
			return e
		}
	}
}

func stopSession(t *testing.T, c *api.Client, session string) error {
	t.Helper()
	return c.Call(ctxFor(t), "session.stop", map[string]string{"session": session}, nil)
}

func transcriptPath(env *serviceEnv, session string) string {
	return filepath.Join(env.ServiceFolder(), "sessions", session, "transcript.jsonl")
}

func transcriptLines(t *testing.T, env *serviceEnv, session string) [][]byte {
	t.Helper()
	data, err := os.ReadFile(transcriptPath(env, session))
	if err != nil {
		t.Fatalf("reading the transcript: %v", err)
	}
	var lines [][]byte
	scanner := bufio.NewScanner(bytes.NewReader(data))
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		lines = append(lines, append([]byte(nil), scanner.Bytes()...))
	}
	return lines
}

func transcriptEvents(t *testing.T, env *serviceEnv, session string) []service.Event {
	t.Helper()
	lines := transcriptLines(t, env, session)
	events := make([]service.Event, 0, len(lines))
	for i, line := range lines[1:] {
		var e service.Event
		if err := json.Unmarshal(line, &e); err != nil {
			t.Fatalf("line %d of the transcript is not an event: %v: %s", i+2, err, line)
		}
		events = append(events, e)
	}
	return events
}

func replay(t *testing.T, c *api.Client, session string) []service.Event {
	t.Helper()
	var last int64 = -1
	for _, s := range listSessions(t, c) {
		if s.Session == session {
			last = s.LastSeq
		}
	}
	if last < 0 {
		t.Fatalf("session.list doesn't hold %s", session)
	}
	subscribe(t, c, session, 0)
	events := make([]service.Event, 0, last)
	for range last {
		events = append(events, nextEvent(t, c))
	}
	assertNoEventWithin(t, c, 200*time.Millisecond)
	return events
}

func sessionState(t *testing.T, c *api.Client, session string) service.State {
	t.Helper()
	for _, s := range listSessions(t, c) {
		if s.Session == session {
			return s.State
		}
	}
	t.Fatalf("session.list doesn't hold %s", session)
	return ""
}

func TestTheAdapterExitsUnexpectedly(t *testing.T) {
	env, c, id := readySession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": "go test ./...", "no_wait": true, "options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}},
		{"pause": "500ms"},
		{"stderr": "adapter going down"},
		{"exit": 3}
	]}]}`)
	pid := readRecord(t, env).PID
	mustPrompt(t, c, id, "go")
	request := waitForKind(t, c, service.KindPermissionRequest)

	var events []service.Event
	for {
		e := nextEvent(t, c)
		events = append(events, e)
		if e.Kind == service.KindState && (e.State == service.StateFailed || e.State == service.StateReady) {
			break
		}
	}
	assertEvents(t, events, "state waiting for approval", "permission_withdrawn ", "state failed")
	if w := events[1]; w.Request != request.Request {
		t.Errorf("the withdrawn event names %s, want %s", w.Request, request.Request)
	}
	assertFailedSaying(t, events[len(events)-1], "Claude Code stopped unexpectedly", "exit code 3")

	deadline := time.Now().Add(serviceWait)
	for {
		data, _ := os.ReadFile(env.LogPath()) // the log may not exist yet
		if strings.Contains(string(data), "adapter going down") {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the service log never held the adapter's standard error: %s", data)
		}
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(5 * time.Second)
	if got := readRecord(t, env).PID; got != pid {
		t.Errorf("a new fake agent %d started after %d exited, want none", got, pid)
	}
	data, err := os.ReadFile(env.LogPath())
	if err != nil {
		t.Fatalf("reading the service log: %v", err)
	}
	if n := strings.Count(string(data), "adapter started"); n != 1 {
		t.Errorf("the service log says the adapter started %d times, want once", n)
	}
}

func TestTheAdapterNeverAnswers(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = `{"initialize": [{"ignore": {}}]}`
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)
	c := env.Connect(t)

	id := mustStartSession(t, c, folder)
	subscribe(t, c, id, 0)
	failed := waitForStateWithin(t, c, service.StateFailed, 35*time.Second)
	assertFailedSaying(t, failed, "Claude Code did not start in time")
	waitGone(t, serviceWait, readRecord(t, env).PID)
}

func TestAnAdapterThatDiesDuringStartupStoppedUnexpectedly(t *testing.T) {
	for _, point := range []string{"initialize", "new_session", "set_mode"} {
		t.Run(point, func(t *testing.T) {
			env := newServiceEnv(t)
			env.Script = `{"` + point + `": [{"exit": 3}]}`
			folder := projectFolder(t)
			env.TrustFolders(t, folder)
			env.StartService(t)

			_, failed := startAndWait(t, env.Connect(t), folder, service.StateFailed)

			assertFailedSaying(t, failed, "Claude Code stopped unexpectedly", "exit code 3")
		})
	}
}

func TestStoppingASessionStopsItsChildProcesses(t *testing.T) {
	env, c, id := readySession(t, childScript)
	agent, child := agentAndChild(t, env)

	start := time.Now()
	if err := stopSession(t, c, id); err != nil {
		t.Fatalf("session.stop returned %v, want {}", err)
	}
	waitGone(t, 10*time.Second-time.Since(start), agent, child)
	waitForState(t, c, service.StateStopped)
}

func TestAnUnexpectedExitStopsTheAdaptersChildProcesses(t *testing.T) {
	env, c, id := readySession(t, `{"new_session": [{"child_ignoring_term": {}}], "prompts": [{"steps": [{"exit": 3}]}]}`)
	agent, child := agentAndChild(t, env)
	t.Cleanup(func() {
		if alive(child) {
			_ = syscall.Kill(child, syscall.SIGKILL) // a child left running by a failed test
		}
	})

	mustPrompt(t, c, id, "go")
	failed := waitForState(t, c, service.StateFailed)
	start := time.Now()

	assertFailedSaying(t, failed, "Claude Code stopped unexpectedly", "exit code 3")
	waitGone(t, 10*time.Second-time.Since(start), agent, child)
}

func TestStoppingASessionGivesItsChildProcessesTimeToExit(t *testing.T) {
	env, c, id := readySession(t, `{"new_session": [{"child_slow_term": "1s"}]}`)
	agent, child := agentAndChild(t, env)

	start := time.Now()
	if err := stopSession(t, c, id); err != nil {
		t.Fatalf("session.stop returned %v, want {}", err)
	}
	waitGone(t, 10*time.Second-time.Since(start), agent, child)
	waitForState(t, c, service.StateStopped)

	if got := readRecord(t, env).Terminated; !slices.Contains(got, child) {
		t.Errorf("the children that finished handling SIGTERM are %v, want %d among them", got, child)
	}
}

func TestStoppingASessionWithdrawsWaitingRequests(t *testing.T) {
	_, c, id, request := waitingSession(t, askScript)

	if err := stopSession(t, c, id); err != nil {
		t.Fatalf("session.stop returned %v, want {}", err)
	}
	var events []service.Event
	for {
		e := nextEvent(t, c)
		events = append(events, e)
		if e.Kind == service.KindState && (e.State == service.StateStopped || e.State == service.StateFailed) {
			break
		}
	}
	assertEvents(t, events, "permission_withdrawn ", "state stopped")
	if events[0].Request != request.Request {
		t.Errorf("the withdrawn event names %s, want %s", events[0].Request, request.Request)
	}
	if got := approvals(t, c); len(got) != 0 {
		t.Errorf("approvals.list holds %+v, want nothing", got)
	}
}

func TestStoppingAStoppedSessionIsRefused(t *testing.T) {
	_, c, id := readySession(t, `{}`)
	if err := stopSession(t, c, id); err != nil {
		t.Fatalf("the first session.stop returned %v, want {}", err)
	}

	assertRemoteError(t, stopSession(t, c, id), service.CodeWrongState, "stopped")
}

func TestSIGTERMStopsTheAdapterAndRemovesTheSocket(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = childScript
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	r := env.StartService(t)
	c := env.Connect(t)
	id, _ := startAndWait(t, c, folder, service.StateReady)
	agent, child := agentAndChild(t, env)

	start := time.Now()
	if err := r.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatalf("sending SIGTERM: %v", err)
	}
	if code := r.Wait(t); code != 0 {
		t.Errorf("the service exited with status %d, want 0: %s", code, r.Stderr())
	}
	if took := time.Since(start); took > 10*time.Second {
		t.Errorf("the service took %v to exit, want at most 10s", took)
	}
	for _, pid := range []int{agent, child} {
		if alive(pid) {
			t.Errorf("process %d is still running after the service exited", pid)
		}
	}
	if _, err := os.Stat(env.SocketPath()); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("serve.sock is still there (%v), want it removed", err)
	}
	events := transcriptEvents(t, env, id)
	if last := events[len(events)-1]; last.Kind != service.KindState || last.State != service.StateStopped {
		t.Errorf("the transcript ends with %+v, want the state stopped", last)
	}
}

func TestTheTranscriptMatchesWhatTheClientSaw(t *testing.T) {
	env, c, id := readySession(t, `{"prompts": [{"steps": [
		{"reply": "Hel"}, {"reply": "lo"},
		`+askStep+`,
		{"reply": "Done"}
	]}]}`)
	mustPrompt(t, c, id, "go")
	request := waitForKind(t, c, service.KindPermissionRequest)
	if err := answerRequest(t, c, request.Request, "allow"); err != nil {
		t.Fatalf("approvals.answer returned %v, want {}", err)
	}
	eventsUntilReady(t, c)

	other := env.Connect(t)
	seen := replay(t, other, id)
	lines := transcriptLines(t, env, id)
	var header struct {
		Session string `json:"session"`
		Folder  string `json:"folder"`
	}
	if err := json.Unmarshal(lines[0], &header); err != nil || header.Session != id || header.Folder == "" {
		t.Errorf("the first line is %s (%v), want the header naming %s and its project folder", lines[0], err, id)
	}
	if got := transcriptEvents(t, env, id); !reflect.DeepEqual(got, seen) {
		t.Errorf("the transcript holds\n%v\nwant what the client saw\n%v", describe(got), describe(seen))
	}
	info, err := os.Stat(transcriptPath(env, id))
	if err != nil {
		t.Fatalf("checking the transcript: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Errorf("the transcript has permissions %o, want 600", perm)
	}
}

func TestTranscriptsSurviveARestart(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = `{"prompts": [{"steps": [{"reply": "hello"}]}]}`
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	r := env.StartService(t)
	c := env.Connect(t)
	first, _ := startAndWait(t, c, folder, service.StateReady)
	mustPrompt(t, c, first, "go")
	eventsUntilReady(t, c)
	if err := stopSession(t, c, first); err != nil {
		t.Fatalf("session.stop returned %v, want {}", err)
	}
	env.Claude.SetAuthStatusJSON(t, `{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty"}`)
	second, _ := startAndWait(t, env.Connect(t), folder, service.StateFailed)
	if err := r.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatalf("sending SIGTERM: %v", err)
	}
	r.Wait(t)

	env.StartService(t)
	c = env.Connect(t)
	if got := sessionState(t, c, first); got != service.StateStopped {
		t.Errorf("the first session is listed as %q, want stopped", got)
	}
	if got := sessionState(t, c, second); got != service.StateFailed {
		t.Errorf("the second session is listed as %q, want failed", got)
	}
	if got, want := replay(t, c, first), transcriptEvents(t, env, first); !reflect.DeepEqual(got, want) {
		t.Errorf("replaying the first session gives\n%v\nwant its transcript\n%v", describe(got), describe(want))
	}
}

const cutOffSession = "s-20261202-120000-abcdef"

func writeCutOffTranscript(t *testing.T, env *serviceEnv, folder string) []service.Event {
	t.Helper()
	dir := filepath.Dir(transcriptPath(env, cutOffSession))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatalf("creating %s: %v", dir, err)
	}
	for _, d := range []string{env.ServiceFolder(), filepath.Dir(dir), dir} {
		if err := os.Chmod(d, 0o700); err != nil {
			t.Fatalf("making %s private: %v", d, err)
		}
	}
	at := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	header, err := json.Marshal(map[string]any{"session": cutOffSession, "folder": folder, "created": at})
	if err != nil {
		t.Fatalf("encoding the header: %v", err)
	}
	adapterVersion := "0.114.0"
	events := []service.Event{
		{Kind: service.KindState, State: service.StateStarting},
		{Kind: service.KindState, State: service.StateReady, ACPSession: "acp-1", AdapterVersion: &adapterVersion},
		{Kind: service.KindPrompt, Text: "go"},
		{Kind: service.KindState, State: service.StateWorking},
		{Kind: service.KindReply, Text: "Hel"},
	}
	data := append(slices.Clone(header), '\n')
	for i := range events {
		events[i].Seq = int64(i + 1)
		events[i].Session = cutOffSession
		events[i].Time = at.Add(time.Duration(i) * time.Second)
		line, err := json.Marshal(events[i])
		if err != nil {
			t.Fatalf("encoding event %d: %v", i+1, err)
		}
		data = append(append(data, line...), '\n')
	}
	data = append(data, `{"seq":6,"session":"`+cutOffSession+`","kind":"rep`...)
	if err := os.WriteFile(transcriptPath(env, cutOffSession), data, 0o600); err != nil {
		t.Fatalf("writing the transcript: %v", err)
	}
	return events
}

func cutOffService(t *testing.T) (*serviceEnv, []service.Event) {
	t.Helper()
	env := newServiceEnv(t)
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	if err := os.MkdirAll(env.ServiceFolder(), 0o700); err != nil {
		t.Fatalf("creating the service folder: %v", err)
	}
	return env, writeCutOffTranscript(t, env, folder)
}

func assertRestartedFrom(t *testing.T, got, complete []service.Event) {
	t.Helper()
	if len(got) != len(complete)+1 {
		t.Fatalf("replay gives %v, want the %d complete events and a stopped state", describe(got), len(complete))
	}
	if !reflect.DeepEqual(got[:len(complete)], complete) {
		t.Errorf("replay begins\n%v\nwant\n%v", describe(got[:len(complete)]), describe(complete))
	}
	last := got[len(got)-1]
	if last.Kind != service.KindState || last.State != service.StateStopped || last.Message != "The service restarted." || last.Seq != int64(len(complete)+1) {
		t.Errorf("replay ends with %+v, want state stopped numbered %d saying The service restarted.", last, len(complete)+1)
	}
}

func TestACutOffTranscriptIsStillRead(t *testing.T) {
	env, complete := cutOffService(t)

	env.StartService(t)
	c := env.Connect(t)

	if got := sessionState(t, c, cutOffSession); got != service.StateStopped {
		t.Errorf("the session is listed as %q, want stopped", got)
	}
	assertRestartedFrom(t, replay(t, c, cutOffSession), complete)
	for i, line := range transcriptLines(t, env, cutOffSession) {
		if !json.Valid(line) {
			t.Errorf("line %d of the transcript is not complete JSON: %s", i+1, line)
		}
	}
}

func TestTwoRestartsInARow(t *testing.T) {
	env, complete := cutOffService(t)
	r := env.StartService(t)
	after := replay(t, env.Connect(t), cutOffSession)
	assertRestartedFrom(t, after, complete)
	if err := r.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatalf("sending SIGTERM: %v", err)
	}
	r.Wait(t)

	env.StartService(t)

	if got := replay(t, env.Connect(t), cutOffSession); !reflect.DeepEqual(got, after) {
		t.Errorf("after the second restart replay gives\n%v\nwant the same as after the first\n%v", describe(got), describe(after))
	}
}

func TestTheAdapterClosesItsOutputAndKeepsRunning(t *testing.T) {
	env, c, id := readySession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": "go test ./...", "no_wait": true, "options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}},
		{"pause": "500ms"},
		{"close_output": {}}
	]}]}`)
	agent := readRecord(t, env).PID
	t.Cleanup(func() {
		if alive(agent) {
			_ = syscall.Kill(agent, syscall.SIGKILL) // a fake agent left running by a failed test
		}
	})
	mustPrompt(t, c, id, "go")
	request := waitForKind(t, c, service.KindPermissionRequest)

	var events []service.Event
	var closed time.Time
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		e, err := c.Next(ctx)
		cancel()
		if err != nil {
			t.Fatalf("after %v, no event came for 10 seconds, and the session is listed as %+v", describe(events), listSessions(t, c))
		}
		events = append(events, e)
		if e.Kind == service.KindPermissionWithdrawn && closed.IsZero() {
			closed = time.Now()
		}
		if e.Kind == service.KindState && (e.State == service.StateFailed || e.State == service.StateReady) {
			break
		}
	}

	assertEvents(t, events, "state waiting for approval", "permission_withdrawn ", "state failed")
	if w := events[1]; w.Request != request.Request {
		t.Errorf("the withdrawn event names %s, want %s", w.Request, request.Request)
	}
	assertFailedSaying(t, events[len(events)-1], "Chorale lost its connection to Claude Code.")
	waitGone(t, 10*time.Second-time.Since(closed), agent)
}
