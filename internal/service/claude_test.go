package service_test

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/service"
)

type fakeClaude struct {
	path   string
	record string
}

func writeFakeClaude(t *testing.T, stdout string, code int) fakeClaude {
	t.Helper()
	dir := t.TempDir()
	record := filepath.Join(dir, "record")
	if err := os.Mkdir(record, 0o700); err != nil {
		t.Fatalf("creating the record folder: %v", err)
	}
	script := "#!/bin/sh\n" +
		"printf '%s\\n' \"$*\" > '" + record + "/args'\n" +
		"pwd -P > '" + record + "/dir'\n" +
		"printf '%s' \"$CHORALE_TEST_MARK|$CHORALE_TEST_OUTSIDE\" > '" + record + "/env'\n" +
		"cat <<'CHORALE_END'\n" + stdout + "\nCHORALE_END\n" +
		"exit " + strconv.Itoa(code) + "\n"
	path := filepath.Join(dir, "claude")
	if err := os.WriteFile(path, []byte(script), 0o700); err != nil {
		t.Fatalf("writing the fake claude: %v", err)
	}
	return fakeClaude{path: path, record: record}
}

func (f fakeClaude) read(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(f.record, name))
	if err != nil {
		t.Fatalf("reading the fake claude's %s: %v", name, err)
	}
	return strings.TrimRight(string(data), "\n")
}

func testContext(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	return ctx
}

func assertErrorSays(t *testing.T, err error, wants ...string) {
	t.Helper()
	if err == nil {
		t.Fatalf("returned no error, want one saying %q", wants)
	}
	for _, want := range wants {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("returned %q, want it to say %q", err, want)
		}
	}
}

func TestTheMinimumClaudeVersion(t *testing.T) {
	if service.MinClaudeVersion != "2.1.328" {
		t.Errorf("the minimum Claude Code version is %q, want %q", service.MinClaudeVersion, "2.1.328")
	}
}

func TestClaudeVersionsAtOrAboveTheMinimumPass(t *testing.T) {
	for _, output := range []string{
		"2.1.334 (Claude Code)",
		"2.1.328 (Claude Code)",
		"2.1.328",
		"2.2.0 (Claude Code)",
		"2.10.0 (Claude Code)",
		"3.0.0 (Claude Code)",
		"2.1.334 (Claude Code)\nsomething else",
	} {
		t.Run(output, func(t *testing.T) {
			claude := writeFakeClaude(t, output, 0)
			if err := service.CheckClaudeVersion(testContext(t), claude.path, nil); err != nil {
				t.Errorf("returned %v, want no error", err)
			}
		})
	}
}

func TestClaudeVersionsBelowTheMinimumFail(t *testing.T) {
	for _, version := range []string{"2.1.327", "2.1.300", "2.1.99", "2.0.999", "1.99.999"} {
		t.Run(version, func(t *testing.T) {
			claude := writeFakeClaude(t, version+" (Claude Code)", 0)
			err := service.CheckClaudeVersion(testContext(t), claude.path, nil)
			want := "Claude Code " + version + " is older than the 2.1.328 the adapter needs"
			if err == nil || err.Error() != want {
				t.Errorf("returned %v, want %q", err, want)
			}
		})
	}
}

func TestUnreadableClaudeVersionsFail(t *testing.T) {
	for _, output := range []string{"", "Claude Code", "2.1", "v2.1.334", "2.1.x (Claude Code)", "2.1.334.1"} {
		t.Run(output, func(t *testing.T) {
			claude := writeFakeClaude(t, output, 0)
			err := service.CheckClaudeVersion(testContext(t), claude.path, nil)
			assertErrorSays(t, err, "could not read Claude Code's version", claude.path)
		})
	}
}

func TestAMissingClaudeFailsTheVersionCheck(t *testing.T) {
	path := filepath.Join(t.TempDir(), "claude")
	err := service.CheckClaudeVersion(testContext(t), path, nil)
	if err == nil || err.Error() != "Claude Code was not found at "+path {
		t.Errorf("returned %v, want %q", err, "Claude Code was not found at "+path)
	}
}

func TestAFailingVersionCommandFails(t *testing.T) {
	claude := writeFakeClaude(t, "2.1.334 (Claude Code)", 3)
	err := service.CheckClaudeVersion(testContext(t), claude.path, nil)
	assertErrorSays(t, err, claude.path, "exit status 3")
}

func TestTheVersionCheckRunsWithTheGivenEnvironment(t *testing.T) {
	t.Setenv("CHORALE_TEST_OUTSIDE", "leaked")
	claude := writeFakeClaude(t, "2.1.334 (Claude Code)", 0)

	if err := service.CheckClaudeVersion(testContext(t), claude.path, []string{"CHORALE_TEST_MARK=given"}); err != nil {
		t.Fatalf("returned %v, want no error", err)
	}
	if got := claude.read(t, "env"); got != "given|" {
		t.Errorf("the fake claude saw CHORALE_TEST_MARK and CHORALE_TEST_OUTSIDE as %q, want %q", got, "given|")
	}
	if got := claude.read(t, "args"); got != "--version" {
		t.Errorf("the fake claude was run with %q, want %q", got, "--version")
	}
}

const subscription = `{"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty"}`

func TestASubscriptionLoginPasses(t *testing.T) {
	claude := writeFakeClaude(t, subscription, 0)
	if err := service.CheckClaudeLogin(testContext(t), claude.path, t.TempDir(), nil); err != nil {
		t.Errorf("returned %v, want no error", err)
	}
}

func TestASignedOutLoginSaysNotLoggedIn(t *testing.T) {
	claude := writeFakeClaude(t, `{"loggedIn": false, "authMethod": "none", "apiProvider": "firstParty"}`, 1)
	err := service.CheckClaudeLogin(testContext(t), claude.path, t.TempDir(), nil)
	assertErrorSays(t, err, "Claude Code is not logged in")
	if err != nil && strings.Contains(err.Error(), "exit status") {
		t.Errorf("returned %q, want it treated as signed out rather than a command error", err)
	}
}

func TestLoginsOffTheSubscriptionFail(t *testing.T) {
	tests := []struct {
		name   string
		status string
		wants  []string
	}{
		{
			name:   "an API key",
			status: `{"loggedIn": true, "authMethod": "api_key", "apiProvider": "firstParty"}`,
			wants:  []string{"an API key", `"api_key"`, "rather than your claude.ai subscription"},
		},
		{
			name:   "an OAuth token",
			status: `{"loggedIn": true, "authMethod": "oauth_token", "apiProvider": "firstParty"}`,
			wants:  []string{"an OAuth token", `"oauth_token"`, "rather than your claude.ai subscription"},
		},
		{
			name:   "an API key helper",
			status: `{"loggedIn": true, "authMethod": "api_key_helper", "apiProvider": "firstParty"}`,
			wants:  []string{"Claude Code would use an API key helper", `"api_key_helper"`, "rather than your claude.ai subscription"},
		},
		{
			name:   "a third-party provider",
			status: `{"loggedIn": true, "authMethod": "third_party", "apiProvider": "bedrock"}`,
			wants:  []string{"a third-party provider", `"third_party"`, "rather than your claude.ai subscription"},
		},
		{
			name:   "an unknown login method",
			status: `{"loggedIn": true, "authMethod": "carrier_pigeon", "apiProvider": "firstParty"}`,
			wants:  []string{`"carrier_pigeon"`, "rather than your claude.ai subscription"},
		},
		{
			name:   "another API provider",
			status: `{"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "vertex"}`,
			wants:  []string{`"vertex"`, "rather than your claude.ai subscription"},
		},
		{
			name:   "no loggedIn field",
			status: `{"authMethod": "claude.ai", "apiProvider": "firstParty"}`,
			wants:  []string{"loggedIn"},
		},
		{
			name:   "no authMethod field",
			status: `{"loggedIn": true, "apiProvider": "firstParty"}`,
			wants:  []string{"authMethod"},
		},
		{
			name:   "no apiProvider field",
			status: `{"loggedIn": true, "authMethod": "claude.ai"}`,
			wants:  []string{"apiProvider"},
		},
		{
			name:   "output that isn't JSON",
			status: `Logged in as cami`,
			wants:  []string{"could not read Claude Code's login status", "Logged in as cami"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			claude := writeFakeClaude(t, tt.status, 0)
			err := service.CheckClaudeLogin(testContext(t), claude.path, t.TempDir(), nil)
			assertErrorSays(t, err, tt.wants...)
		})
	}
}

func TestFailingLoginCommandsFail(t *testing.T) {
	tests := []struct {
		name   string
		status string
		code   int
		wants  []string
	}{
		{
			name:  "status 1 with no output",
			code:  1,
			wants: []string{"exit status 1"},
		},
		{
			name:   "status 2 with output that isn't JSON",
			status: "something broke",
			code:   2,
			wants:  []string{"exit status 2", "something broke"},
		},
		{
			name:   "status 1 with a subscription login",
			status: subscription,
			code:   1,
			wants:  []string{"exit status 1"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			claude := writeFakeClaude(t, tt.status, tt.code)
			err := service.CheckClaudeLogin(testContext(t), claude.path, t.TempDir(), nil)
			assertErrorSays(t, err, tt.wants...)
		})
	}
}

func TestAMissingClaudeFailsTheLoginCheck(t *testing.T) {
	path := filepath.Join(t.TempDir(), "claude")
	err := service.CheckClaudeLogin(testContext(t), path, t.TempDir(), nil)
	if err == nil || err.Error() != "Claude Code was not found at "+path {
		t.Errorf("returned %v, want %q", err, "Claude Code was not found at "+path)
	}
}

func TestTheLoginCheckRunsInTheProjectFolderWithTheGivenEnvironment(t *testing.T) {
	t.Setenv("CHORALE_TEST_OUTSIDE", "leaked")
	claude := writeFakeClaude(t, subscription, 0)
	folder := t.TempDir()

	if err := service.CheckClaudeLogin(testContext(t), claude.path, folder, []string{"CHORALE_TEST_MARK=given"}); err != nil {
		t.Fatalf("returned %v, want no error", err)
	}
	wantDir, err := filepath.EvalSymlinks(folder)
	if err != nil {
		t.Fatalf("resolving %s: %v", folder, err)
	}
	if got := claude.read(t, "dir"); got != wantDir {
		t.Errorf("the fake claude ran in %q, want %q", got, wantDir)
	}
	if got := claude.read(t, "env"); got != "given|" {
		t.Errorf("the fake claude saw CHORALE_TEST_MARK and CHORALE_TEST_OUTSIDE as %q, want %q", got, "given|")
	}
	if got := claude.read(t, "args"); got != "auth status --json" {
		t.Errorf("the fake claude was run with %q, want %q", got, "auth status --json")
	}
}

// writeSlowClaude writes a claude that waits on a child process, and returns its path and the
// file where it writes the child's process identifier.
func writeSlowClaude(t *testing.T) (string, string) {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "claude")
	pidFile := filepath.Join(dir, "child.pid")
	script := "#!/bin/sh\nsleep 30 &\necho $! > '" + pidFile + "'\nwait\necho 2.1.334\n"
	if err := os.WriteFile(path, []byte(script), 0o700); err != nil {
		t.Fatalf("writing the slow claude: %v", err)
	}
	return path, pidFile
}

func assertChildGone(t *testing.T, pidFile string) {
	t.Helper()
	data, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatalf("reading the child's process identifier: %v", err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(data)))
	if err != nil {
		t.Fatalf("the child's process identifier is %q: %v", data, err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for syscall.Kill(pid, 0) == nil {
		if time.Now().After(deadline) {
			_ = syscall.Kill(pid, syscall.SIGKILL) // the test's own leftover
			t.Fatalf("the check's child process %d still runs after the check was stopped", pid)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestTheChecksBeforeASessionHaveAFifteenSecondLimit(t *testing.T) {
	if service.CheckTimeout != 15*time.Second {
		t.Errorf("the checks' limit is %v, want 15s", service.CheckTimeout)
	}
}

func TestAVersionCheckThatDoesNotAnswerIsStopped(t *testing.T) {
	path, pidFile := writeSlowClaude(t)
	start := time.Now()

	err := service.CheckClaudeVersionWithin(testContext(t), path, nil, 300*time.Millisecond)

	assertErrorSays(t, err, "Claude Code's version check did not answer in 300ms")
	if took := time.Since(start); took > 3*time.Second {
		t.Errorf("the check took %v, want it stopped soon after its 300ms limit", took)
	}
	assertChildGone(t, pidFile)
}

func TestALoginCheckThatDoesNotAnswerIsStopped(t *testing.T) {
	path, pidFile := writeSlowClaude(t)
	start := time.Now()

	err := service.CheckClaudeLoginWithin(testContext(t), path, t.TempDir(), nil, 300*time.Millisecond)

	assertErrorSays(t, err, "Claude Code's login check did not answer in 300ms")
	if took := time.Since(start); took > 3*time.Second {
		t.Errorf("the check took %v, want it stopped soon after its 300ms limit", took)
	}
	assertChildGone(t, pidFile)
}
