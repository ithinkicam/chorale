package termtest

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/fakeagent"
	"github.com/ithinkicam/chorale/internal/service"
)

const (
	fakeAgentPackage  = "github.com/ithinkicam/chorale/internal/fakeagent/cmd/fakeagent"
	fakeClaudePackage = "github.com/ithinkicam/chorale/internal/fakeclaude"
	maxSocketBytes    = 103
)

var built struct {
	once                  sync.Once
	fakeAgent, fakeClaude string
	err                   error
}

// buildFakes builds the fake agent and fake claude once for the test process, into a
// folder every process shares. Each is built beside its place and renamed over it, so
// a process that is running the old file keeps it.
func buildFakes() (agent, claude string, err error) {
	built.once.Do(func() {
		dir := filepath.Join(os.TempDir(), fmt.Sprintf("chorale-termtest-%d", os.Getuid()))
		if built.err = os.MkdirAll(dir, 0o700); built.err != nil {
			return
		}
		built.fakeAgent = filepath.Join(dir, "fakeagent")
		built.fakeClaude = filepath.Join(dir, "fakeclaude")
		for pkg, out := range map[string]string{fakeAgentPackage: built.fakeAgent, fakeClaudePackage: built.fakeClaude} {
			scratch := fmt.Sprintf("%s.%d", out, os.Getpid())
			if built.err = BuildBinary(pkg, scratch, ""); built.err != nil {
				return
			}
			if built.err = os.Rename(scratch, out); built.err != nil {
				return
			}
		}
	})
	return built.fakeAgent, built.fakeClaude, built.err
}

// ServiceOptions say how StartService sets up the service.
type ServiceOptions struct {
	// Script is the fake agent's script as a JSON object, without its record folder. Empty means "{}".
	Script string
	// Untrusted leaves the project folder out of the folders Claude Code trusts.
	Untrusted bool
	// Folder is the project folder, which must exist. Empty means a new temporary folder.
	Folder string
	// LoggedOut makes the fake claude report that it isn't logged in.
	LoggedOut bool
	// NotListening leaves the service ready but not listening, until Launch.
	NotListening bool
}

// Service is an in-process session service backed by the fake agent and a fake claude.
type Service struct {
	// Home is the service's temporary HOME, short enough for its socket path.
	Home string
	// Folder is the project folder, which the service trusts unless the options say otherwise.
	Folder string
	// Socket is the path of the service's socket.
	Socket string
	// Record is the fake agent's record folder.
	Record string
	// Claude is the fake claude's folder, where its version and login status are set.
	Claude string

	manager *service.Manager
	server  *api.Server
	closed  sync.Once
}

// StartService starts a service on a short temporary socket, with the fake agent and a fake
// claude, and stops it when the test ends.
func StartService(t testing.TB, opts ServiceOptions) *Service {
	t.Helper()
	agent, claude, err := buildFakes()
	if err != nil {
		t.Fatalf("building the fake agent and fake claude: %v", err)
	}
	home, err := os.MkdirTemp("/tmp", "ch-")
	if err != nil {
		t.Fatalf("creating a temporary HOME under /tmp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(home) }) // a leftover temporary HOME is harmless
	dir := filepath.Join(home, "Library", "Application Support", "Chorale")
	s := &Service{Home: home, Socket: filepath.Join(dir, "serve.sock"), Record: filepath.Join(t.TempDir(), "record")}
	if len(s.Socket) > maxSocketBytes {
		t.Fatalf("the socket path %q is %d bytes, over %d", s.Socket, len(s.Socket), maxSocketBytes)
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatalf("creating %s: %v", dir, err)
	}
	folder, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolving the project folder: %v", err)
	}
	if opts.Folder != "" {
		if folder, err = filepath.EvalSymlinks(opts.Folder); err != nil {
			t.Fatalf("resolving the project folder %s: %v", opts.Folder, err)
		}
	}
	s.Folder = folder
	s.Claude = filepath.Join(t.TempDir(), "claude-bin")
	claudePath := installFakeClaude(t, claude, s.Claude)
	if opts.LoggedOut {
		writeFile(t, filepath.Join(s.Claude, "auth_status.json"), `{"loggedIn":false}`+"\n")
	}
	if opts.Untrusted {
		trustFolders(t, home)
	} else {
		trustFolders(t, home, folder)
	}

	script := opts.Script
	if script == "" {
		script = "{}"
	}
	s.manager = service.NewManager(service.Config{
		Dir:         dir,
		Home:        home,
		Adapter:     agent,
		AdapterArgs: []string{writeScript(t, script, s.Record)},
		Claude:      claudePath,
		Env:         []string{"HOME=" + home, "PATH=" + os.Getenv("PATH")},
	})
	s.server = api.NewServer(s.manager, api.Options{Version: "0.0.0-test", Adapters: s.manager.AdapterProcesses})
	if opts.NotListening {
		t.Cleanup(s.Close)
		return s
	}
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: s.Socket, Net: "unix"})
	if err != nil {
		t.Fatalf("listening on %s: %v", s.Socket, err)
	}
	go func() { _ = s.server.Serve(ln) }() // Serve's error after Close is nil, and Close is how the test ends it
	t.Cleanup(s.Close)
	return s
}

// Close stops the service and its sessions.
func (s *Service) Close() {
	s.closed.Do(func() {
		s.manager.Shutdown()
		_ = s.server.Close() // the test is over with the service
	})
}

// Dial connects a client to the service.
func (s *Service) Dial(t testing.TB) *api.Client {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	c, err := api.Dial(ctx, s.Socket)
	if err != nil {
		t.Fatalf("connecting to %s: %v", s.Socket, err)
	}
	t.Cleanup(func() { _ = c.Close() }) // the connection may be closed already
	return c
}

// FakeAgentRecord reads what the fake agent wrote to its record folder.
func (s *Service) FakeAgentRecord(t testing.TB) *fakeagent.Record {
	t.Helper()
	rec, err := fakeagent.ReadRecord(s.Record)
	if err != nil {
		t.Fatalf("reading the fake agent's record: %v", err)
	}
	return rec
}

func installFakeClaude(t testing.TB, source, dir string) string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatalf("creating %s: %v", dir, err)
	}
	data, err := os.ReadFile(source)
	if err != nil {
		t.Fatalf("reading the fake claude %s: %v", source, err)
	}
	path := filepath.Join(dir, "claude")
	if err := os.WriteFile(path, data, 0o700); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
	writeFile(t, filepath.Join(dir, "version.txt"), "2.1.334\n")
	writeFile(t, filepath.Join(dir, "auth_status.json"), `{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}`+"\n")
	return path
}

func writeFile(t testing.TB, path, text string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
}

func trustFolders(t testing.TB, home string, folders ...string) {
	t.Helper()
	projects := map[string]map[string]bool{}
	for _, folder := range folders {
		projects[folder] = map[string]bool{"hasTrustDialogAccepted": true}
	}
	data, err := json.Marshal(map[string]any{"projects": projects})
	if err != nil {
		t.Fatalf("encoding .claude.json: %v", err)
	}
	writeFile(t, filepath.Join(home, ".claude.json"), string(data)+"\n")
}

func writeScript(t testing.TB, script, record string) string {
	t.Helper()
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(script), &fields); err != nil {
		t.Fatalf("the fake agent's script %s is not a JSON object: %v", script, err)
	}
	recordJSON, err := json.Marshal(record)
	if err != nil {
		t.Fatalf("encoding the record folder: %v", err)
	}
	fields["record"] = recordJSON
	data, err := json.Marshal(fields)
	if err != nil {
		t.Fatalf("encoding the fake agent's script: %v", err)
	}
	path := filepath.Join(t.TempDir(), "script.json")
	writeFile(t, path, string(data))
	return path
}

// StartSession starts a session in the project folder and returns its identifier.
func (s *Service) StartSession(t testing.TB) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	var result struct {
		Session string `json:"session"`
	}
	if err := s.Dial(t).Call(ctx, "session.start", map[string]string{"folder": s.Folder}, &result); err != nil {
		t.Fatalf("starting a session in %s: %v", s.Folder, err)
	}
	return result.Session
}

// Sessions lists the service's sessions, newest first.
func (s *Service) Sessions(t testing.TB) []service.SessionInfo {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	var result struct {
		Sessions []service.SessionInfo `json:"sessions"`
	}
	if err := s.Dial(t).Call(ctx, "session.list", nil, &result); err != nil {
		t.Fatalf("listing the sessions: %v", err)
	}
	return result.Sessions
}

// WaitForState waits until the session is in the state, and fails the test if it isn't within DefaultTimeout.
func (s *Service) WaitForState(t testing.TB, session string, state service.State) {
	t.Helper()
	deadline := time.Now().Add(DefaultTimeout)
	for {
		for _, info := range s.Sessions(t) {
			if info.Session == session && info.State == state {
				return
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("the session %s never became %s; the service holds %v", session, state, s.Sessions(t))
		}
		time.Sleep(pollInterval)
	}
}

// StopSession stops the session and waits until it is stopped.
func (s *Service) StopSession(t testing.TB, session string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	if err := s.Dial(t).Call(ctx, "session.stop", map[string]string{"session": session}, nil); err != nil {
		t.Fatalf("stopping %s: %v", session, err)
	}
	s.WaitForState(t, session, service.StateStopped)
}

// Launch makes a service that StartService left not listening start to listen.
func (s *Service) Launch(t testing.TB) {
	t.Helper()
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: s.Socket, Net: "unix"})
	if err != nil {
		t.Fatalf("listening on %s: %v", s.Socket, err)
	}
	go func() { _ = s.server.Serve(ln) }() // Serve's error after Close is nil, and Close is how the test ends it
	t.Cleanup(s.Close)
}

// Prompt sends a prompt to the session and waits until its turn has ended.
func (s *Service) Prompt(t testing.TB, session, text string) {
	t.Helper()
	c := s.Dial(t)
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	if err := c.Call(ctx, "session.subscribe", map[string]any{"session": session, "after": 0}, nil); err != nil {
		t.Fatalf("subscribing to %s: %v", session, err)
	}
	if err := c.Call(ctx, "session.prompt", map[string]string{"session": session, "text": text}, nil); err != nil {
		t.Fatalf("prompting %s: %v", session, err)
	}
	for {
		e, err := c.Next(ctx)
		if err != nil {
			t.Fatalf("waiting for the turn to end: %v", err)
		}
		if e.Kind == service.KindTurnEnd {
			return
		}
	}
}

// PromptWithoutWaiting sends a prompt to the session and returns once the service has taken it.
func (s *Service) PromptWithoutWaiting(t testing.TB, session, text string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	if err := s.Dial(t).Call(ctx, "session.prompt", map[string]string{"session": session, "text": text}, nil); err != nil {
		t.Fatalf("prompting %s: %v", session, err)
	}
}

// PromptMany sends n prompts one after another over one connection, waiting for each turn to end.
func (s *Service) PromptMany(t testing.TB, session string, n int) {
	t.Helper()
	c := s.Dial(t)
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout*20)
	defer cancel()
	if err := c.Call(ctx, "session.subscribe", map[string]any{"session": session, "after": 0}, nil); err != nil {
		t.Fatalf("subscribing to %s: %v", session, err)
	}
	for i := range n {
		if err := c.Call(ctx, "session.prompt", map[string]string{"session": session, "text": fmt.Sprintf("question %d", i+1)}, nil); err != nil {
			t.Fatalf("prompting %s: %v", session, err)
		}
		for {
			e, err := c.Next(ctx)
			if err != nil {
				t.Fatalf("waiting for turn %d to end: %v", i+1, err)
			}
			if e.Kind == service.KindTurnEnd {
				break
			}
		}
	}
}
