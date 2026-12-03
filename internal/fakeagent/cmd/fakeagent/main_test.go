package main_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	acp "github.com/coder/acp-go-sdk"
	"github.com/coder/websocket"

	"github.com/ithinkicam/chorale/internal/fakeagent"
)

const waitLimit = 10 * time.Second

var binPath string

func TestMain(m *testing.M) {
	os.Exit(runTests(m))
}

func runTests(m *testing.M) int {
	dir, err := os.MkdirTemp("", "fakeagent-bin-")
	if err != nil {
		fmt.Fprintf(os.Stderr, "creating a folder for the fake agent: %v\n", err)
		return 1
	}
	defer func() { _ = os.RemoveAll(dir) }() // a leftover build folder is harmless
	binPath = filepath.Join(dir, "fakeagent")
	if out, err := exec.Command("go", "build", "-o", binPath, ".").CombinedOutput(); err != nil {
		fmt.Fprintf(os.Stderr, "building the fake agent: %v\n%s", err, out)
		return 1
	}
	return m.Run()
}

func fakeAgentBinary(t *testing.T) string {
	t.Helper()
	return binPath
}

func TestASlowChildFinishesHandlingSIGTERMBeforeItExits(t *testing.T) {
	bin := fakeAgentBinary(t)
	tmp := shortTempDir(t)
	record := filepath.Join(tmp, "record")
	scriptPath := writeScript(t, tmp, map[string]any{
		"record":      record,
		"new_session": []any{map[string]any{"child_slow_term": "300ms"}},
	})
	cmd := exec.Command(bin, scriptPath)
	cmd.Dir = tmp
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatalf("opening the agent's standard input: %v", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatalf("opening the agent's standard output: %v", err)
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting the fake agent: %v", err)
	}
	t.Cleanup(func() { _ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }) // the group may already be gone
	client := acp.NewClientSideConnection(nopClient{}, stdin, stdout)
	ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
	defer cancel()
	if _, err := client.Initialize(ctx, acp.InitializeRequest{ProtocolVersion: acp.ProtocolVersionNumber}); err != nil {
		t.Fatalf("initialize returned %v, want no error", err)
	}
	if _, err := client.NewSession(ctx, acp.NewSessionRequest{Cwd: tmp, McpServers: []acp.McpServer{}}); err != nil {
		t.Fatalf("session/new returned %v, want no error", err)
	}
	rec, err := fakeagent.ReadRecord(record)
	if err != nil || len(rec.Children) != 1 || rec.Children[0].Kind != "slow_term" {
		t.Fatalf("the record holds the children %+v (%v), want one slow_term", rec, err)
	}
	child := rec.Children[0].PID

	start := time.Now()
	if err := syscall.Kill(child, syscall.SIGTERM); err != nil {
		t.Fatalf("sending SIGTERM to the child %d: %v", child, err)
	}
	for syscall.Kill(child, 0) == nil {
		if time.Since(start) > waitLimit {
			t.Fatalf("the child %d is still running %v after SIGTERM", child, waitLimit)
		}
		time.Sleep(10 * time.Millisecond)
	}

	if took := time.Since(start); took < 300*time.Millisecond {
		t.Errorf("the child exited %v after SIGTERM, want at least 300ms", took)
	}
	rec, err = fakeagent.ReadRecord(record)
	if err != nil || len(rec.Terminated) != 1 || rec.Terminated[0] != child {
		t.Errorf("the record holds the finished children %v (%v), want %d", rec.Terminated, err, child)
	}
}

func TestADetachedAnsweringChildLeavesTheTreeButNotTheGroup(t *testing.T) {
	bin := fakeAgentBinary(t)
	tmp := shortTempDir(t)
	server := startAnswerServer(t, filepath.Join(tmp, "serve.sock"), false)
	record := filepath.Join(tmp, "record")
	scriptPath := writeScript(t, tmp, map[string]any{
		"record": record,
		"new_session": []any{
			map[string]any{"child_answering": map[string]any{"socket": server.socket, "option": "allow", "detached": true}},
		},
	})

	cmd := exec.Command(bin, scriptPath)
	cmd.Dir = tmp
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatalf("opening the agent's standard input: %v", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatalf("opening the agent's standard output: %v", err)
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting the fake agent: %v", err)
	}
	t.Cleanup(func() { _ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }) // the group may already be gone

	client := acp.NewClientSideConnection(nopClient{}, stdin, stdout)
	ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
	defer cancel()
	if _, err := client.Initialize(ctx, acp.InitializeRequest{ProtocolVersion: acp.ProtocolVersionNumber}); err != nil {
		t.Fatalf("initialize returned %v, want no error", err)
	}
	if _, err := client.NewSession(ctx, acp.NewSessionRequest{Cwd: tmp, McpServers: []acp.McpServer{}}); err != nil {
		t.Fatalf("session/new returned %v, want no error", err)
	}
	server.waitAnswer(t)

	var rec *fakeagent.Record
	deadline := time.Now().Add(waitLimit)
	for {
		rec, err = fakeagent.ReadRecord(record)
		if err == nil && len(rec.Answers) > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the detached child never recorded its answer: %v", err)
		}
		time.Sleep(20 * time.Millisecond)
	}
	got := rec.Answers[0]
	if got.Outcome != "answered" {
		t.Errorf("the detached child's answer ended %+v, want answered", got)
	}
	if len(rec.Children) != 1 || got.Parent == cmd.Process.Pid || got.Parent == rec.Children[0].PID {
		t.Errorf("the detached child's parent is %d, with the agent %d and its children %+v, want a parent outside the agent's tree", got.Parent, cmd.Process.Pid, rec.Children)
	}
	if got.Group != cmd.Process.Pid {
		t.Errorf("the detached child's process group is %d, want the agent's %d", got.Group, cmd.Process.Pid)
	}
}

func TestTheCommandRunsItsScriptWithChildrenStandardErrorAndExit(t *testing.T) {
	bin := fakeAgentBinary(t)
	tmp := shortTempDir(t)
	server := startAnswerServer(t, filepath.Join(tmp, "serve.sock"), false)
	record := filepath.Join(tmp, "record")
	scriptPath := writeScript(t, tmp, map[string]any{
		"record": record,
		"new_session": []any{
			map[string]any{"child_ignoring_term": map[string]any{}},
			map[string]any{"child_answering": map[string]any{"socket": server.socket, "option": "allow"}},
		},
		"prompts": []any{map[string]any{"steps": []any{
			map[string]any{"reply": "Hello"},
			map[string]any{"stderr": "adapter going down"},
			map[string]any{"exit": 3},
		}}},
	})

	cmd := exec.Command(bin, scriptPath)
	cmd.Dir = tmp
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatalf("opening the agent's standard input: %v", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatalf("opening the agent's standard output: %v", err)
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting the fake agent: %v", err)
	}
	t.Cleanup(func() { _ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }) // the group may already be gone

	client := acp.NewClientSideConnection(nopClient{}, stdin, stdout)
	ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
	defer cancel()
	if _, err := client.Initialize(ctx, acp.InitializeRequest{ProtocolVersion: acp.ProtocolVersionNumber}); err != nil {
		t.Fatalf("initialize returned %v, want no error", err)
	}
	session, err := client.NewSession(ctx, acp.NewSessionRequest{Cwd: tmp, McpServers: []acp.McpServer{}})
	if err != nil {
		t.Fatalf("session/new returned %v, want no error", err)
	}

	answer := server.waitAnswer(t)
	if answer.Request != "req-1" || answer.Option != "allow" {
		t.Errorf("the child answered %+v, want request req-1 with option allow", answer)
	}

	if _, err := client.Prompt(ctx, acp.PromptRequest{SessionId: session.SessionId, Prompt: []acp.ContentBlock{acp.TextBlock("go")}}); err == nil {
		t.Error("prompt returned no error after the agent exited, want one")
	}
	err = cmd.Wait()
	var exitErr *exec.ExitError
	if !errors.As(err, &exitErr) || exitErr.ExitCode() != 3 {
		t.Errorf("the fake agent ended with %v, want exit status 3", err)
	}
	if got := stderr.String(); !strings.Contains(got, "adapter going down\n") {
		t.Errorf("standard error is %q, want it to hold %q", got, "adapter going down\n")
	}

	rec, err := fakeagent.ReadRecord(record)
	if err != nil {
		t.Fatalf("ReadRecord returned %v, want no error", err)
	}
	if rec.PID != cmd.Process.Pid {
		t.Errorf("recorded process ID is %d, want %d", rec.PID, cmd.Process.Pid)
	}
	if rec.Dir != tmp {
		t.Errorf("recorded working folder is %q, want %q", rec.Dir, tmp)
	}
	if len(rec.Children) != 2 {
		t.Fatalf("recorded children are %+v, want two", rec.Children)
	}
	if rec.Children[0].Kind != "ignoring_term" || rec.Children[1].Kind != "answering" {
		t.Errorf("recorded children are %+v, want ignoring_term then answering", rec.Children)
	}
	if len(rec.Answers) != 1 || rec.Answers[0].Outcome != "answered" {
		t.Errorf("recorded answers are %+v, want one answered", rec.Answers)
	}

	stubborn := rec.Children[0].PID
	if err := syscall.Kill(stubborn, syscall.SIGTERM); err != nil {
		t.Fatalf("sending SIGTERM to the child %d: %v", stubborn, err)
	}
	time.Sleep(300 * time.Millisecond)
	if err := syscall.Kill(stubborn, 0); err != nil {
		t.Errorf("the child %d is gone after SIGTERM (%v), want it still running", stubborn, err)
	}
	if err := syscall.Kill(stubborn, syscall.SIGKILL); err != nil {
		t.Errorf("sending SIGKILL to the child %d: %v", stubborn, err)
	}
}

func TestAnAnsweringChildRecordsAClosedConnection(t *testing.T) {
	bin := fakeAgentBinary(t)
	tmp := shortTempDir(t)
	server := startAnswerServer(t, filepath.Join(tmp, "serve.sock"), true)
	record := filepath.Join(tmp, "record")
	scriptPath := writeScript(t, tmp, map[string]any{
		"record": record,
		"initialize": []any{
			map[string]any{"child_answering": map[string]any{"socket": server.socket, "option": "allow"}},
			map[string]any{"exit": 0},
		},
	})

	cmd := exec.Command(bin, scriptPath)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatalf("opening the agent's standard input: %v", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatalf("opening the agent's standard output: %v", err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting the fake agent: %v", err)
	}
	client := acp.NewClientSideConnection(nopClient{}, stdin, stdout)
	ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
	defer cancel()
	_, _ = client.Initialize(ctx, acp.InitializeRequest{ProtocolVersion: acp.ProtocolVersionNumber}) // the agent exits instead of answering
	if err := cmd.Wait(); err != nil {
		t.Errorf("the fake agent ended with %v, want exit status 0", err)
	}

	deadline := time.Now().Add(waitLimit)
	for {
		rec, err := fakeagent.ReadRecord(record)
		if err != nil {
			t.Fatalf("ReadRecord returned %v, want no error", err)
		}
		if len(rec.Answers) > 0 {
			if rec.Answers[0].Outcome != "closed" {
				t.Errorf("recorded answer is %+v, want outcome closed", rec.Answers[0])
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the answering child recorded nothing")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if server.answered() {
		t.Error("the server received an answer through a connection it closed")
	}
}

func TestTheCommandRefusesABadScript(t *testing.T) {
	bin := fakeAgentBinary(t)
	tmp := t.TempDir()
	path := filepath.Join(tmp, "script.json")
	if err := os.WriteFile(path, []byte(`{"record": "/tmp/r", "prompts": [{"steps": [{"dance": {}}]}]}`), 0o600); err != nil {
		t.Fatalf("writing script: %v", err)
	}

	out, err := exec.Command(bin, path).CombinedOutput()
	var exitErr *exec.ExitError
	if !errors.As(err, &exitErr) || exitErr.ExitCode() != 2 {
		t.Errorf("the fake agent ended with %v, want exit status 2", err)
	}
	if !strings.Contains(string(out), `unknown step "dance"`) {
		t.Errorf("output is %q, want it to name the unknown step", out)
	}
}

func TestTheCommandNeedsOneScript(t *testing.T) {
	bin := fakeAgentBinary(t)

	out, err := exec.Command(bin).CombinedOutput()
	var exitErr *exec.ExitError
	if !errors.As(err, &exitErr) || exitErr.ExitCode() != 2 {
		t.Errorf("the fake agent ended with %v, want exit status 2", err)
	}
	if !strings.Contains(string(out), "usage") {
		t.Errorf("output is %q, want a usage message", out)
	}
}

func shortTempDir(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "fa-")
	if err != nil {
		t.Fatalf("creating a temporary folder under /tmp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) }) // a leftover temporary folder is harmless
	resolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatalf("resolving %s: %v", dir, err)
	}
	return resolved
}

func writeScript(t *testing.T, dir string, script map[string]any) string {
	t.Helper()
	data, err := json.Marshal(script)
	if err != nil {
		t.Fatalf("encoding script: %v", err)
	}
	path := filepath.Join(dir, "script.json")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatalf("writing script: %v", err)
	}
	return path
}

type answerParams struct {
	Request string `json:"request"`
	Option  string `json:"option"`
}

type answerServer struct {
	socket  string
	answers chan answerParams
	mu      sync.Mutex
	got     bool
}

func startAnswerServer(t *testing.T, socket string, refuse bool) *answerServer {
	t.Helper()
	ln, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatalf("listening on %s: %v", socket, err)
	}
	s := &answerServer{socket: socket, answers: make(chan answerParams, 1)}
	mux := http.NewServeMux()
	mux.HandleFunc("/v1", func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		if refuse {
			_ = conn.Close(websocket.StatusPolicyViolation, "refused") // the peer may already be gone
			return
		}
		defer func() { _ = conn.CloseNow() }() // the peer may already be gone
		s.serve(r.Context(), conn)
	})
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: waitLimit}
	go func() { _ = srv.Serve(ln) }()     // Serve returns once the test closes the server
	t.Cleanup(func() { _ = srv.Close() }) // closing an idle test server can't fail usefully
	return s
}

func (s *answerServer) serve(ctx context.Context, conn *websocket.Conn) {
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var req struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
			Params answerParams    `json:"params"`
		}
		if json.Unmarshal(data, &req) != nil {
			return
		}
		var result any = map[string]any{}
		switch req.Method {
		case "approvals.list":
			result = map[string]any{"approvals": []any{map[string]any{
				"session": "s-1", "request": "req-1", "title": "go test ./...",
				"options": []any{map[string]any{"id": "allow", "name": "Allow once", "kind": "allow_once"}},
			}}}
		case "approvals.answer":
			s.mu.Lock()
			s.got = true
			s.mu.Unlock()
			s.answers <- req.Params
		}
		resp, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": req.ID, "result": result})
		if err != nil {
			return
		}
		if conn.Write(ctx, websocket.MessageText, resp) != nil {
			return
		}
	}
}

func (s *answerServer) waitAnswer(t *testing.T) answerParams {
	t.Helper()
	select {
	case a := <-s.answers:
		return a
	case <-time.After(waitLimit):
		t.Fatal("the answering child sent no answer")
		return answerParams{}
	}
}

func (s *answerServer) answered() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.got
}

type nopClient struct{}

func (nopClient) RequestPermission(context.Context, acp.RequestPermissionRequest) (acp.RequestPermissionResponse, error) {
	return acp.RequestPermissionResponse{Outcome: acp.NewRequestPermissionOutcomeCancelled()}, nil
}

func (nopClient) SessionUpdate(context.Context, acp.SessionNotification) error { return nil }

func (nopClient) CompleteElicitation(context.Context, acp.CompleteElicitationNotification) error {
	return nil
}

func (nopClient) CreateElicitation(context.Context, acp.CreateElicitationRequest) (acp.CreateElicitationResponse, error) {
	return acp.CreateElicitationResponse{}, acp.NewMethodNotFound("elicitation/create")
}

func (nopClient) ReadTextFile(context.Context, acp.ReadTextFileRequest) (acp.ReadTextFileResponse, error) {
	return acp.ReadTextFileResponse{}, acp.NewMethodNotFound("fs/read_text_file")
}

func (nopClient) WriteTextFile(context.Context, acp.WriteTextFileRequest) (acp.WriteTextFileResponse, error) {
	return acp.WriteTextFileResponse{}, acp.NewMethodNotFound("fs/write_text_file")
}

func (nopClient) CreateTerminal(context.Context, acp.CreateTerminalRequest) (acp.CreateTerminalResponse, error) {
	return acp.CreateTerminalResponse{}, acp.NewMethodNotFound("terminal/create")
}

func (nopClient) KillTerminal(context.Context, acp.KillTerminalRequest) (acp.KillTerminalResponse, error) {
	return acp.KillTerminalResponse{}, acp.NewMethodNotFound("terminal/kill")
}

func (nopClient) TerminalOutput(context.Context, acp.TerminalOutputRequest) (acp.TerminalOutputResponse, error) {
	return acp.TerminalOutputResponse{}, acp.NewMethodNotFound("terminal/output")
}

func (nopClient) ReleaseTerminal(context.Context, acp.ReleaseTerminalRequest) (acp.ReleaseTerminalResponse, error) {
	return acp.ReleaseTerminalResponse{}, acp.NewMethodNotFound("terminal/release")
}

func (nopClient) WaitForTerminalExit(context.Context, acp.WaitForTerminalExitRequest) (acp.WaitForTerminalExitResponse, error) {
	return acp.WaitForTerminalExitResponse{}, acp.NewMethodNotFound("terminal/wait_for_exit")
}
