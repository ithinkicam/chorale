package e2e

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

const maxSocketPathBytes = 103

type serviceEnv struct {
	Home   string
	Claude *fakeClaudeEnv
	// Script is the fake agent's script, as JSON, without its record folder.
	Script string
	// Record is the fake agent's record folder.
	Record string
	// Env holds variables the service starts with, beyond HOME and PATH.
	Env []string
}

type fakeClaudeEnv struct {
	dir  string
	path string
}

type fakeClaudeCall struct {
	Args []string          `json:"args"`
	Dir  string            `json:"dir"`
	Env  map[string]string `json:"env"`
}

type claudeConfig struct {
	Projects map[string]claudeProject `json:"projects"`
}

type claudeProject struct {
	HasTrustDialogAccepted bool `json:"hasTrustDialogAccepted"`
}

func newServiceEnv(t *testing.T) *serviceEnv {
	t.Helper()

	home, err := os.MkdirTemp("/tmp", "ch-")
	if err != nil {
		t.Fatalf("creating temporary HOME under /tmp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(home) }) // leftover temporary HOME is harmless

	env := &serviceEnv{
		Home:   home,
		Claude: newFakeClaudeEnv(t, filepath.Join(t.TempDir(), "claude-bin")),
		Script: `{}`,
		Record: filepath.Join(t.TempDir(), "record"),
	}
	if sock := env.SocketPath(); len(sock) > maxSocketPathBytes {
		t.Fatalf("socket path %q is %d bytes, over %d", sock, len(sock), maxSocketPathBytes)
	}
	return env
}

func (e *serviceEnv) SocketPath() string {
	return filepath.Join(e.Home, "Library", "Application Support", "Chorale", "serve.sock")
}

func (e *serviceEnv) TrustFolders(t *testing.T, folders ...string) {
	t.Helper()
	trustFoldersIn(t, e.Home, folders...)
}

func trustFoldersIn(t *testing.T, dir string, folders ...string) {
	t.Helper()

	projects := make(map[string]claudeProject, len(folders))
	for _, folder := range folders {
		projects[folder] = claudeProject{HasTrustDialogAccepted: true}
	}
	data, err := json.Marshal(claudeConfig{Projects: projects})
	if err != nil {
		t.Fatalf("encoding .claude.json: %v", err)
	}
	path := filepath.Join(dir, ".claude.json")
	if err := os.WriteFile(path, append(data, '\n'), 0o600); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
}

func newFakeClaudeEnv(t *testing.T, dir string) *fakeClaudeEnv {
	t.Helper()

	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatalf("creating fake claude folder %s: %v", dir, err)
	}
	binData, err := os.ReadFile(fakeClaude)
	if err != nil {
		t.Fatalf("reading built fake claude binary %s: %v", fakeClaude, err)
	}
	dst := filepath.Join(dir, "claude")
	if err := os.WriteFile(dst, binData, 0o700); err != nil {
		t.Fatalf("copying fake claude to %s: %v", dst, err)
	}

	env := &fakeClaudeEnv{dir: dir, path: dst}
	env.SetVersion(t, "2.1.334")
	env.SetAuthStatusJSON(t, `{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}`)
	return env
}

func (f *fakeClaudeEnv) Path() string {
	return f.path
}

func (f *fakeClaudeEnv) SetVersion(t *testing.T, version string) {
	t.Helper()

	path := filepath.Join(f.dir, "version.txt")
	if err := os.WriteFile(path, []byte(version+"\n"), 0o600); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
}

func (f *fakeClaudeEnv) SetAuthStatusJSON(t *testing.T, raw string) {
	t.Helper()

	path := filepath.Join(f.dir, "auth_status.json")
	if err := os.WriteFile(path, []byte(raw+"\n"), 0o600); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
}

func (f *fakeClaudeEnv) SetAuthStatusDelay(t *testing.T, delay time.Duration) {
	t.Helper()

	path := filepath.Join(f.dir, "auth_status_delay.txt")
	if err := os.WriteFile(path, []byte(delay.String()+"\n"), 0o600); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
}

func (f *fakeClaudeEnv) RecordedEnv(t *testing.T) map[string]string {
	t.Helper()

	path := filepath.Join(f.dir, "env.json")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	var env map[string]string
	if err := json.Unmarshal(data, &env); err != nil {
		t.Fatalf("decoding %s: %v", path, err)
	}
	return env
}

func (f *fakeClaudeEnv) RecordedCalls(t *testing.T) []fakeClaudeCall {
	t.Helper()

	path := filepath.Join(f.dir, "calls.jsonl")
	file, err := os.Open(path)
	if err != nil {
		t.Fatalf("opening %s: %v", path, err)
	}
	defer func() { _ = file.Close() }() // read-only call log

	var calls []fakeClaudeCall
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		var call fakeClaudeCall
		if err := json.Unmarshal(scanner.Bytes(), &call); err != nil {
			t.Fatalf("decoding call in %s: %v", path, err)
		}
		calls = append(calls, call)
	}
	if err := scanner.Err(); err != nil {
		t.Fatalf("scanning %s: %v", path, err)
	}
	return calls
}
