package e2e

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/fakeagent"
	"github.com/ithinkicam/chorale/internal/service"
)

var blockedBilling = []string{
	"ANTHROPIC_API_KEY",
	"ANTHROPIC_AUTH_TOKEN",
	"ANTHROPIC_BASE_URL",
	"CLAUDE_CODE_OAUTH_TOKEN",
	"ANTHROPIC_PROFILE",
	"OPENAI_API_KEY",
	"CLAUDE_CODE_USE_BEDROCK",
	"CLAUDE_CODE_USE_VERTEX",
	"CLAUDE_CODE_USE_FOUNDRY",
	"CLAUDE_CODE_USE_MANTLE",
	"CLAUDE_CODE_USE_ANTHROPIC_AWS",
	"CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
	"CLAUDE_CODE_USE_GATEWAY",
}

func projectFolder(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolving the project folder: %v", err)
	}
	return dir
}

func ctxFor(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), serviceWait)
	t.Cleanup(cancel)
	return ctx
}

func startSession(t *testing.T, c *api.Client, folder string) (string, error) {
	t.Helper()
	var result struct {
		Session string `json:"session"`
	}
	err := c.Call(ctxFor(t), "session.start", map[string]string{"folder": folder}, &result)
	return result.Session, err
}

func mustStartSession(t *testing.T, c *api.Client, folder string) string {
	t.Helper()
	id, err := startSession(t, c, folder)
	if err != nil {
		t.Fatalf("session.start returned %v, want a session", err)
	}
	if id == "" {
		t.Fatal("session.start returned an empty session identifier")
	}
	return id
}

func subscribe(t *testing.T, c *api.Client, session string, after int64) {
	t.Helper()
	params := map[string]any{"session": session, "after": after}
	if err := c.Call(ctxFor(t), "session.subscribe", params, nil); err != nil {
		t.Fatalf("session.subscribe returned %v, want {}", err)
	}
}

func nextEvent(t *testing.T, c *api.Client) service.Event {
	t.Helper()
	e, err := c.Next(ctxFor(t))
	if err != nil {
		t.Fatalf("no next event: %v", err)
	}
	return e
}

func waitForState(t *testing.T, c *api.Client, want service.State) service.Event {
	t.Helper()
	for {
		e := nextEvent(t, c)
		if e.Kind != service.KindState {
			continue
		}
		if e.State == want {
			return e
		}
		if e.State == service.StateFailed || e.State == service.StateStopped {
			t.Fatalf("the session became %q (%s), want %q", e.State, e.Message, want)
		}
	}
}

func startAndWait(t *testing.T, c *api.Client, folder string, want service.State) (string, service.Event) {
	t.Helper()
	id := mustStartSession(t, c, folder)
	subscribe(t, c, id, 0)
	return id, waitForState(t, c, want)
}

func assertNoAgentStarted(t *testing.T, env *serviceEnv) {
	t.Helper()
	if _, err := os.Stat(filepath.Join(env.Record, "agent.json")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the fake agent left a record in %s (%v), want none started", env.Record, err)
	}
}

func readRecord(t *testing.T, env *serviceEnv) *fakeagent.Record {
	t.Helper()
	rec, err := fakeagent.ReadRecord(env.Record)
	if err != nil {
		t.Fatalf("reading the fake agent's record: %v", err)
	}
	return rec
}

func listSessions(t *testing.T, c *api.Client) []service.SessionInfo {
	t.Helper()
	var result struct {
		Sessions []service.SessionInfo `json:"sessions"`
	}
	if err := c.Call(ctxFor(t), "session.list", nil, &result); err != nil {
		t.Fatalf("session.list returned %v", err)
	}
	return result.Sessions
}

func assertFailedSaying(t *testing.T, e service.Event, phrases ...string) {
	t.Helper()
	for _, p := range phrases {
		if !strings.Contains(e.Message, p) {
			t.Errorf("the failed state says %q, want it to include %q", e.Message, p)
		}
	}
}

func runningService1(t *testing.T) (*serviceEnv, *api.Client, string) {
	t.Helper()
	env := newServiceEnv(t)
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)
	return env, env.Connect(t), folder
}

func TestStartingASessionInAProjectFolder(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = `{"session_id": "acp-7", "agent_info": {"name": "claude-agent-acp", "version": "0.114.0"}}`
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)
	c := env.Connect(t)

	id := mustStartSession(t, c, folder)
	subscribe(t, c, id, 0)
	first := nextEvent(t, c)
	if first.Kind != service.KindState || first.State != service.StateStarting || first.Seq != 1 {
		t.Errorf("the first event is %+v, want state starting numbered 1", first)
	}
	ready := waitForState(t, c, service.StateReady)
	if ready.ACPSession != "acp-7" || ready.AdapterVersion == nil || *ready.AdapterVersion != "0.114.0" {
		t.Errorf("the ready event is %+v, want ACP session acp-7 and adapter version 0.114.0", ready)
	}

	rec := readRecord(t, env)
	dir, err := filepath.EvalSymlinks(rec.Dir)
	if err != nil || dir != folder {
		t.Errorf("the fake agent's working folder is %s (%v), want %s", rec.Dir, err, folder)
	}
	if got, want := rec.Methods(), []string{"initialize", "session/new", "session/set_mode"}; !slices.Equal(got, want) {
		t.Errorf("the fake agent received %q, want %q and nothing else", got, want)
	}
	var init struct {
		ProtocolVersion    int                        `json:"protocolVersion"`
		ClientCapabilities map[string]json.RawMessage `json:"clientCapabilities"`
		Meta               json.RawMessage            `json:"_meta"`
	}
	if err := json.Unmarshal(rec.Received("initialize")[0].Params, &init); err != nil {
		t.Fatalf("decoding initialize: %v", err)
	}
	caps := init.ClientCapabilities
	if init.ProtocolVersion != 1 || len(caps) != 2 || string(caps["auth"]) != "{}" || string(caps["fs"]) != "{}" || init.Meta != nil {
		t.Errorf("initialize sent protocol %d, capabilities %v and _meta %s, want 1, an empty auth and fs only, and no _meta", init.ProtocolVersion, caps, init.Meta)
	}
	var newSession struct {
		Cwd  string          `json:"cwd"`
		Meta json.RawMessage `json:"_meta"`
	}
	if err := json.Unmarshal(rec.Received("session/new")[0].Params, &newSession); err != nil {
		t.Fatalf("decoding session/new: %v", err)
	}
	if newSession.Cwd != folder {
		t.Errorf("session/new named the folder %s, want %s", newSession.Cwd, folder)
	}
	if newSession.Meta != nil {
		t.Errorf("session/new sent the _meta %s, want none", newSession.Meta)
	}
	var setMode struct {
		ModeID string          `json:"modeId"`
		Meta   json.RawMessage `json:"_meta"`
	}
	if err := json.Unmarshal(rec.Received("session/set_mode")[0].Params, &setMode); err != nil {
		t.Fatalf("decoding session/set_mode: %v", err)
	}
	if setMode.ModeID != "auto" {
		t.Errorf("session/set_mode asked for %q, want auto", setMode.ModeID)
	}
	if setMode.Meta != nil {
		t.Errorf("session/set_mode sent the _meta %s, want none", setMode.Meta)
	}
}

func TestClaudeCodeNeedsALogin(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = `{"new_session": [{"error": {"code": -32000, "message": "Authentication required"}}]}`
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)
	c := env.Connect(t)

	_, failed := startAndWait(t, c, folder, service.StateFailed)
	assertFailedSaying(t, failed, "Claude Code needs you to log in", "in a terminal")
	if got := readRecord(t, env).Received("authenticate"); len(got) != 0 {
		t.Errorf("the fake agent received %d authenticate requests, want none", len(got))
	}
}

func TestAFolderThatDoesNotExist(t *testing.T) {
	env, c, folder := runningService1(t)
	missing := filepath.Join(folder, "missing")

	_, err := startSession(t, c, missing)
	assertRemoteError(t, err, service.CodeBadFolder, missing)
	assertRemoteError(t, err, service.CodeBadFolder, "does not exist")
	assertNoAgentStarted(t, env)
	if got := listSessions(t, c); len(got) != 0 {
		t.Errorf("session.list holds %v, want nothing", got)
	}
}

func TestMissingProjectFolderErrorCode(t *testing.T) {
	_, c, folder := runningService1(t)

	_, err := startSession(t, c, filepath.Join(folder, "missing"))
	assertRemoteError(t, err, -32007, "")
}

func TestAnUntrustedFolderIsRefused(t *testing.T) {
	env, c, _ := runningService1(t)
	untrusted := projectFolder(t)

	_, err := startSession(t, c, untrusted)
	assertRemoteError(t, err, service.CodeUntrusted, untrusted)
	assertRemoteError(t, err, service.CodeUntrusted, "hasn't trusted")
	assertNoAgentStarted(t, env)
}

func TestUntrustedProjectFolderErrorCode(t *testing.T) {
	_, c, _ := runningService1(t)

	_, err := startSession(t, c, projectFolder(t))
	assertRemoteError(t, err, -32008, "")
}

func TestTrustPassesDownFromAParentFolder(t *testing.T) {
	_, c, folder := runningService1(t)
	inner := filepath.Join(folder, "inner")
	if err := os.Mkdir(inner, 0o700); err != nil {
		t.Fatalf("creating %s: %v", inner, err)
	}

	startAndWait(t, c, inner, service.StateReady)
}

func TestTrustStopsAtAGitRepository(t *testing.T) {
	env, c, folder := runningService1(t)
	repo := filepath.Join(folder, "repo")
	if err := os.MkdirAll(filepath.Join(repo, ".git"), 0o700); err != nil {
		t.Fatalf("creating %s: %v", repo, err)
	}

	_, err := startSession(t, c, repo)
	assertRemoteError(t, err, service.CodeUntrusted, "hasn't trusted")
	assertNoAgentStarted(t, env)
}

func TestTrustStopsAtAGitWorktree(t *testing.T) {
	env, c, folder := runningService1(t)
	worktree := filepath.Join(folder, "worktree")
	if err := os.Mkdir(worktree, 0o700); err != nil {
		t.Fatalf("creating %s: %v", worktree, err)
	}
	if err := os.WriteFile(filepath.Join(worktree, ".git"), []byte("gitdir: /elsewhere\n"), 0o600); err != nil {
		t.Fatalf("writing the .git file: %v", err)
	}

	_, err := startSession(t, c, worktree)
	assertRemoteError(t, err, service.CodeUntrusted, "hasn't trusted")
	assertNoAgentStarted(t, env)
}

func TestASymlinkOutsideATrustedFolderIsRefused(t *testing.T) {
	env, c, folder := runningService1(t)
	link := filepath.Join(folder, "link")
	if err := os.Symlink(projectFolder(t), link); err != nil {
		t.Fatalf("creating %s: %v", link, err)
	}

	_, err := startSession(t, c, link)
	assertRemoteError(t, err, service.CodeUntrusted, "hasn't trusted")
	assertNoAgentStarted(t, env)
}

func TestASecondSessionIsRefused(t *testing.T) {
	env, c, folder := runningService1(t)
	first, _ := startAndWait(t, c, folder, service.StateReady)
	pid := readRecord(t, env).PID

	_, err := startSession(t, c, folder)
	assertRemoteError(t, err, service.CodeSessionRunning, "already running")
	rec := readRecord(t, env)
	if rec.PID != pid || len(rec.Received("initialize")) != 1 {
		t.Errorf("a second fake agent started (process %d, %d initialize requests), want only process %d", rec.PID, len(rec.Received("initialize")), pid)
	}
	if got := listSessions(t, c); len(got) != 1 || got[0].Session != first {
		t.Errorf("session.list holds %v, want only %s", got, first)
	}
}

func TestSecondSessionErrorCode(t *testing.T) {
	_, c, folder := runningService1(t)
	startAndWait(t, c, folder, service.StateReady)

	_, err := startSession(t, c, folder)
	assertRemoteError(t, err, -32003, "")
}

func TestAFailedSessionCanBeReplaced(t *testing.T) {
	env, c, folder := runningService1(t)
	env.Claude.SetVersion(t, "2.1.300")
	startAndWait(t, c, folder, service.StateFailed)

	env.Claude.SetVersion(t, "2.1.334")
	startAndWait(t, c, folder, service.StateReady)
}

func TestTheAdapterIsToldWhichClaudeCodeToRun(t *testing.T) {
	env, c, folder := runningService1(t)
	startAndWait(t, c, folder, service.StateReady)

	got := readRecord(t, env).Env
	if got["CLAUDE_CODE_EXECUTABLE"] != env.Claude.Path() {
		t.Errorf("CLAUDE_CODE_EXECUTABLE is %q, want %q", got["CLAUDE_CODE_EXECUTABLE"], env.Claude.Path())
	}
	if got["CLAUDE_AGENT_ACP_PROTOCOL"] != "v1" {
		t.Errorf("CLAUDE_AGENT_ACP_PROTOCOL is %q, want v1", got["CLAUDE_AGENT_ACP_PROTOCOL"])
	}
}

func TestClaudeCodeIsTooOld(t *testing.T) {
	env, c, folder := runningService1(t)
	env.Claude.SetVersion(t, "2.1.300")

	_, failed := startAndWait(t, c, folder, service.StateFailed)
	assertFailedSaying(t, failed, "Claude Code 2.1.300 is older than the 2.1.328")
	assertNoAgentStarted(t, env)
}

func TestClaudeCodeIsMissing(t *testing.T) {
	env := newServiceEnv(t)
	missing := filepath.Join(t.TempDir(), "claude")
	env.Claude.path = missing
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)
	c := env.Connect(t)

	_, failed := startAndWait(t, c, folder, service.StateFailed)
	assertFailedSaying(t, failed, "Claude Code was not found at "+missing)
	assertNoAgentStarted(t, env)
}

func TestAnAPIKeyHelperIsRefused(t *testing.T) {
	env, c, folder := runningService1(t)
	env.Claude.SetAuthStatusJSON(t, `{"loggedIn":true,"authMethod":"api_key_helper","apiProvider":"firstParty"}`)

	_, failed := startAndWait(t, c, folder, service.StateFailed)
	assertFailedSaying(t, failed, "an API key helper", "subscription")
	assertNoAgentStarted(t, env)
}

func TestNoLoginIsRefused(t *testing.T) {
	env, c, folder := runningService1(t)
	env.Claude.SetAuthStatusJSON(t, `{"loggedIn":false}`)

	_, failed := startAndWait(t, c, folder, service.StateFailed)
	assertFailedSaying(t, failed, "Claude Code is not logged in")
	assertNoAgentStarted(t, env)
}

func TestTheLoginCheckDoesntAnswer(t *testing.T) {
	env, c, folder := runningService1(t)
	env.Claude.SetAuthStatusDelay(t, time.Minute)

	id := mustStartSession(t, c, folder)
	subscribe(t, c, id, 0)
	failed := waitForStateWithin(t, c, service.StateFailed, 20*time.Second)

	assertFailedSaying(t, failed, "Claude Code's login check did not answer in 15 seconds")
	assertNoAgentStarted(t, env)
}

func TestTrustIsReadFromClaudeCodesConfigFolder(t *testing.T) {
	env := newServiceEnv(t)
	folder := projectFolder(t)
	config := t.TempDir()
	trustFoldersIn(t, config, folder)
	env.Env = append(env.Env, "CLAUDE_CONFIG_DIR="+config)
	env.StartService(t)

	startAndWait(t, env.Connect(t), folder, service.StateReady)
}

func TestTrustInHOMEDoesntCountWhenClaudeCodesConfigFolderIsSet(t *testing.T) {
	env := newServiceEnv(t)
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	config := t.TempDir()
	trustFoldersIn(t, config)
	env.Env = append(env.Env, "CLAUDE_CONFIG_DIR="+config)
	env.StartService(t)

	_, err := startSession(t, env.Connect(t), folder)

	assertRemoteError(t, err, service.CodeUntrusted, "hasn't trusted")
	assertNoAgentStarted(t, env)
}

func TestASessionStartedThroughASymbolicLinkRunsInTheResolvedFolder(t *testing.T) {
	env, c, folder := runningService1(t)
	link := filepath.Join(t.TempDir(), "project-link")
	if err := os.Symlink(folder, link); err != nil {
		t.Fatalf("linking %s to %s: %v", link, folder, err)
	}

	startAndWait(t, c, link, service.StateReady)

	var logins []string
	for _, call := range env.Claude.RecordedCalls(t) {
		if len(call.Args) > 0 && call.Args[0] == "auth" {
			logins = append(logins, call.Dir)
		}
	}
	if len(logins) != 1 || logins[0] != folder {
		t.Errorf("the login check ran in %q, want once in %s", logins, folder)
	}
	rec := readRecord(t, env)
	if rec.Dir != folder {
		t.Errorf("the fake agent ran in %s, want %s", rec.Dir, folder)
	}
	var newSession struct {
		Cwd string `json:"cwd"`
	}
	if err := json.Unmarshal(rec.Received("session/new")[0].Params, &newSession); err != nil {
		t.Fatalf("decoding session/new: %v", err)
	}
	if newSession.Cwd != folder {
		t.Errorf("session/new named the folder %s, want %s", newSession.Cwd, folder)
	}
}

func billingEnv() ([]string, map[string]string) {
	markers := make(map[string]string, len(blockedBilling))
	var vars []string
	for i, name := range blockedBilling {
		markers[name] = fmt.Sprintf("marker-%02d-do-not-leak", i)
		vars = append(vars, name+"="+markers[name])
	}
	return vars, markers
}

func TestOrdinaryVariablesReachTheAdapter(t *testing.T) {
	env := newServiceEnv(t)
	billing, _ := billingEnv()
	ordinary := map[string]string{
		"LANG":          "en_GB.UTF-8",
		"LC_CTYPE":      "en_GB.UTF-8",
		"SSH_AUTH_SOCK": "/tmp/agent.sock",
	}
	for name, value := range ordinary {
		env.Env = append(env.Env, name+"="+value)
	}
	env.Env = append(env.Env, billing...)
	ordinary["HOME"] = env.Home
	ordinary["PATH"] = os.Getenv("PATH")
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)
	c := env.Connect(t)
	startAndWait(t, c, folder, service.StateReady)

	for who, got := range map[string]map[string]string{
		"the fake agent":  readRecord(t, env).Env,
		"the fake claude": env.Claude.RecordedEnv(t),
	} {
		for name, want := range ordinary {
			if got[name] != want {
				t.Errorf("%s has %s=%q, want %q", who, name, got[name], want)
			}
		}
		for _, name := range blockedBilling {
			if _, ok := got[name]; ok {
				t.Errorf("%s has %s, want it removed", who, name)
			}
		}
		for _, name := range []string{"CLAUDE_CODE_EXECUTABLE", "CLAUDE_AGENT_ACP_PROTOCOL"} {
			if _, ok := got[name]; !ok {
				t.Errorf("%s has no %s", who, name)
			}
		}
	}
}

func TestKeysThatSwitchBillingNeverReachTheAdapter(t *testing.T) {
	env := newServiceEnv(t)
	billing, markers := billingEnv()
	env.Env = append(env.Env, "SSH_AUTH_SOCK=/tmp/agent.sock")
	env.Env = append(env.Env, billing...)
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)
	c := env.Connect(t)
	startAndWait(t, c, folder, service.StateReady)

	logData, err := os.ReadFile(env.LogPath())
	if err != nil {
		t.Fatalf("reading the service log: %v", err)
	}
	for who, got := range map[string]map[string]string{
		"the fake agent":  readRecord(t, env).Env,
		"the fake claude": env.Claude.RecordedEnv(t),
	} {
		if got["SSH_AUTH_SOCK"] != "/tmp/agent.sock" {
			t.Errorf("%s has SSH_AUTH_SOCK=%q, want /tmp/agent.sock", who, got["SSH_AUTH_SOCK"])
		}
		for _, name := range blockedBilling {
			if _, ok := got[name]; ok {
				t.Errorf("%s has %s, want it removed", who, name)
			}
		}
		for name, value := range got {
			for blocked, marker := range markers {
				if strings.Contains(value, marker) {
					t.Errorf("%s's %s holds the marker for %s", who, name, blocked)
				}
			}
		}
	}
	for blocked, marker := range markers {
		if strings.Contains(string(logData), marker) {
			t.Errorf("the service log holds the marker for %s", blocked)
		}
	}
}

func TestStartingTheClaudeSessionFails(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = `{"new_session": [{"error": {"message": "Could not start"}}]}`
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)

	_, failed := startAndWait(t, env.Connect(t), folder, service.StateFailed)
	assertFailedSaying(t, failed, "Could not start")
}

func TestSettingTheStartingModeFails(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = `{"set_mode": [{"error": {"message": "auto mode unavailable"}}]}`
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)

	_, failed := startAndWait(t, env.Connect(t), folder, service.StateFailed)
	assertFailedSaying(t, failed, "auto mode unavailable")
	if got := readRecord(t, env).Received("session/set_mode"); len(got) != 1 {
		t.Errorf("the fake agent received %d session/set_mode requests, want exactly 1", len(got))
	}
}

func TestListingSessions(t *testing.T) {
	_, c, folder := runningService1(t)
	id, _ := startAndWait(t, c, folder, service.StateReady)

	got := listSessions(t, c)
	want := service.SessionInfo{Session: id, Folder: folder, State: service.StateReady, LastSeq: 2}
	if len(got) != 1 || got[0] != want {
		t.Errorf("session.list returned %+v, want only %+v", got, want)
	}
}

func TestSubscribingWithoutASequenceNumber(t *testing.T) {
	_, c, _ := runningService1(t)

	err := c.Call(ctxFor(t), "session.subscribe", map[string]string{"session": "s-1"}, nil)
	assertRemoteError(t, err, -32602, "after")
}

func TestANegativeSequenceNumber(t *testing.T) {
	_, c, _ := runningService1(t)

	err := c.Call(ctxFor(t), "session.subscribe", map[string]any{"session": "s-1", "after": -1}, nil)
	assertRemoteError(t, err, -32602, "after")
}
