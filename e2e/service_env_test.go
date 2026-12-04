package e2e

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestEnvBuildsChoraleAndFakeClaude(t *testing.T) {
	for name, path := range map[string]string{
		"chorale":    chorale,
		"fakeClaude": fakeClaude,
	} {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatalf("stat %s (%s): %v", name, path, err)
		}
		if info.Mode()&0o111 == 0 {
			t.Fatalf("%s (%s) mode is %v, want executable", name, path, info.Mode())
		}
	}

	out, err := exec.Command(chorale, "--version").CombinedOutput()
	if err != nil {
		t.Fatalf("running chorale --version: %v\n%s", err, out)
	}
	if got, want := string(out), "chorale "+testVersion+"\n"; got != want {
		t.Errorf("chorale --version printed %q, want %q", got, want)
	}
}

func TestEnvChoosesShortHomeUnderTmp(t *testing.T) {
	env := newServiceEnv(t)

	if !strings.HasPrefix(env.Home, "/tmp/") {
		t.Errorf("HOME is %q, want it under /tmp/", env.Home)
	}
	info, err := os.Stat(env.Home)
	if err != nil {
		t.Fatalf("stat HOME %q: %v", env.Home, err)
	}
	if !info.IsDir() {
		t.Fatalf("HOME %q is not a folder", env.Home)
	}

	sock := env.SocketPath()
	if len(sock) > maxSocketPathBytes {
		t.Errorf("socket path %q is %d bytes, want at most %d", sock, len(sock), maxSocketPathBytes)
	}

	resolvedHome, err := filepath.EvalSymlinks(env.Home)
	if err != nil {
		t.Fatalf("resolving HOME %q: %v", env.Home, err)
	}
	resolvedSock := filepath.Join(resolvedHome, "Library", "Application Support", "Chorale", "serve.sock")
	if len(resolvedSock) > maxSocketPathBytes {
		t.Errorf("resolved socket path %q is %d bytes, want at most %d", resolvedSock, len(resolvedSock), maxSocketPathBytes)
	}
}

func TestEnvWritesClaudeTrustConfig(t *testing.T) {
	env := newServiceEnv(t)
	folderA := t.TempDir()
	folderB := t.TempDir()

	env.TrustFolders(t, folderA, folderB)

	configPath := filepath.Join(env.Home, ".claude.json")
	info, err := os.Stat(configPath)
	if err != nil {
		t.Fatalf("stat %s: %v", configPath, err)
	}
	if got := info.Mode().Perm(); got != 0o600 {
		t.Errorf(".claude.json permissions are %04o, want 0600", got)
	}

	data, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatalf("reading %s: %v", configPath, err)
	}
	var cfg struct {
		Projects map[string]struct {
			HasTrustDialogAccepted bool `json:"hasTrustDialogAccepted"`
		} `json:"projects"`
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		t.Fatalf("decoding .claude.json: %v", err)
	}
	if len(cfg.Projects) != 2 {
		t.Fatalf(".claude.json has %d projects, want 2: %s", len(cfg.Projects), data)
	}
	for _, folder := range []string{folderA, folderB} {
		entry, ok := cfg.Projects[folder]
		if !ok {
			t.Errorf(".claude.json is missing %q: %s", folder, data)
			continue
		}
		if !entry.HasTrustDialogAccepted {
			t.Errorf("project %q hasTrustDialogAccepted = false, want true", folder)
		}
	}
}

func TestFakeClaudeReportsVersion(t *testing.T) {
	env := newServiceEnv(t)

	stdout, code := runFakeClaude(t, env.Claude.Path(), "", nil, "--version")
	if code != 0 {
		t.Fatalf("default --version exited with %d, want 0", code)
	}
	if stdout != "2.1.334\n" {
		t.Errorf("default --version printed %q, want %q", stdout, "2.1.334\n")
	}

	env.Claude.SetVersion(t, "2.1.300")
	stdout, code = runFakeClaude(t, env.Claude.Path(), "", nil, "--version")
	if code != 0 {
		t.Fatalf("custom --version exited with %d, want 0", code)
	}
	if stdout != "2.1.300\n" {
		t.Errorf("custom --version printed %q, want %q", stdout, "2.1.300\n")
	}
}

func TestFakeClaudeReportsAuthStatusAndExitCode(t *testing.T) {
	env := newServiceEnv(t)

	stdout, code := runFakeClaude(t, env.Claude.Path(), "", nil, "auth", "status", "--json")
	if code != 0 {
		t.Fatalf("default auth status exited with %d, want 0", code)
	}
	var status struct {
		LoggedIn    bool   `json:"loggedIn"`
		AuthMethod  string `json:"authMethod"`
		APIProvider string `json:"apiProvider"`
	}
	if err := json.Unmarshal([]byte(stdout), &status); err != nil {
		t.Fatalf("decoding default auth status %q: %v", stdout, err)
	}
	if !status.LoggedIn || status.AuthMethod != "claude.ai" || status.APIProvider != "firstParty" {
		t.Errorf("default auth status = %+v, want claude.ai firstParty loggedIn", status)
	}

	loggedOut := `{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty"}`
	env.Claude.SetAuthStatusJSON(t, loggedOut)
	stdout, code = runFakeClaude(t, env.Claude.Path(), "", nil, "auth", "status", "--json")
	if code != 1 {
		t.Errorf("logged-out auth status exited with %d, want 1", code)
	}
	if strings.TrimSpace(stdout) != loggedOut {
		t.Errorf("logged-out auth status printed %q, want %q", stdout, loggedOut)
	}

	helper := `{"loggedIn":true,"authMethod":"api_key_helper","apiProvider":"firstParty"}`
	env.Claude.SetAuthStatusJSON(t, helper)
	stdout, code = runFakeClaude(t, env.Claude.Path(), "", nil, "auth", "status", "--json")
	if code != 0 {
		t.Errorf("api_key_helper auth status exited with %d, want 0", code)
	}
	if strings.TrimSpace(stdout) != helper {
		t.Errorf("api_key_helper auth status printed %q, want %q", stdout, helper)
	}
}

func TestFakeClaudeRecordsOnlyPassedEnvironment(t *testing.T) {
	t.Setenv("CHORALE_OUTER_LEAK", "must_not_appear")
	env := newServiceEnv(t)
	projectDir := t.TempDir()

	_, code := runFakeClaude(
		t,
		env.Claude.Path(),
		projectDir,
		[]string{"CHORALE_A=one", "CHORALE_B=two"},
		"auth", "status", "--json",
	)
	if code != 0 {
		t.Fatalf("auth status exited with %d, want 0", code)
	}

	gotEnv := env.Claude.RecordedEnv(t)
	wantEnv := map[string]string{
		"CHORALE_A": "one",
		"CHORALE_B": "two",
	}
	if !reflect.DeepEqual(gotEnv, wantEnv) {
		t.Errorf("recorded environment = %v, want exactly %v", gotEnv, wantEnv)
	}

	calls := env.Claude.RecordedCalls(t)
	if len(calls) != 1 {
		t.Fatalf("recorded %d calls, want 1", len(calls))
	}
	wantArgs := []string{"auth", "status", "--json"}
	if !reflect.DeepEqual(calls[0].Args, wantArgs) {
		t.Errorf("recorded args = %v, want %v", calls[0].Args, wantArgs)
	}
	wantDir, err := filepath.EvalSymlinks(projectDir)
	if err != nil {
		t.Fatalf("resolving projectDir: %v", err)
	}
	gotDir, err := filepath.EvalSymlinks(calls[0].Dir)
	if err != nil {
		t.Fatalf("resolving recorded dir %q: %v", calls[0].Dir, err)
	}
	if gotDir != wantDir {
		t.Errorf("recorded working dir = %q, want %q", gotDir, wantDir)
	}
	if !reflect.DeepEqual(calls[0].Env, wantEnv) {
		t.Errorf("recorded call env = %v, want %v", calls[0].Env, wantEnv)
	}
}

func TestFakeClaudeCopiesAreIsolatedPerTest(t *testing.T) {
	env1 := newServiceEnv(t)
	env2 := newServiceEnv(t)

	if env1.Home == env2.Home {
		t.Errorf("two test environments share HOME %q", env1.Home)
	}
	if env1.Claude.Path() == env2.Claude.Path() {
		t.Errorf("two test environments share fake claude path %q", env1.Claude.Path())
	}

	env1.Claude.SetVersion(t, "2.1.300")
	env2.Claude.SetVersion(t, "2.1.335")

	out1, code1 := runFakeClaude(t, env1.Claude.Path(), "", nil, "--version")
	out2, code2 := runFakeClaude(t, env2.Claude.Path(), "", nil, "--version")
	if code1 != 0 || code2 != 0 {
		t.Fatalf("exit codes = (%d, %d), want (0, 0)", code1, code2)
	}
	if out1 != "2.1.300\n" || out2 != "2.1.335\n" {
		t.Errorf("versions = (%q, %q), want (%q, %q)", out1, out2, "2.1.300\n", "2.1.335\n")
	}
}

func runFakeClaude(t *testing.T, bin, dir string, env []string, args ...string) (string, int) {
	t.Helper()
	cmd := exec.Command(bin, args...)
	if dir != "" {
		cmd.Dir = dir
	}
	if env != nil {
		cmd.Env = env
	}
	out, err := cmd.Output()
	if err == nil {
		return string(out), 0
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return string(out), exitErr.ExitCode()
	}
	t.Fatalf("running fake claude %v: %v", args, err)
	return "", -1
}
