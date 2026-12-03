package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// MinClaudeVersion is the oldest Claude Code that the pinned adapter, @agentclientprotocol/claude-agent-acp 0.114.0, can run.
const MinClaudeVersion = "2.1.328"

var loginMethods = map[string]string{ //nolint:gosec // names of login methods, not credentials
	"api_key":        "an API key",
	"oauth_token":    "an OAuth token",
	"api_key_helper": "an API key helper",
	"third_party":    "a third-party provider",
}

// CheckTimeout is how long each check before a session may take before it is stopped.
const CheckTimeout = 15 * time.Second

type slowCheckError struct {
	check string
	limit time.Duration
}

func (e *slowCheckError) Error() string {
	limit := e.limit.String()
	if e.limit%time.Second == 0 {
		limit = fmt.Sprintf("%d seconds", int(e.limit/time.Second))
	}
	return fmt.Sprintf("Claude Code's %s did not answer in %s", e.check, limit)
}

// CheckClaudeVersion runs the claude command at path with --version in the environment env,
// and fails unless it reports MinClaudeVersion or later within CheckTimeout.
func CheckClaudeVersion(ctx context.Context, path string, env []string) error {
	return checkClaudeVersion(ctx, path, env, CheckTimeout)
}

func checkClaudeVersion(ctx context.Context, path string, env []string, limit time.Duration) error {
	out, err := runClaude(ctx, path, "", env, "version check", limit, "--version")
	var slow *slowCheckError
	if errors.As(err, &slow) {
		return err
	}
	if err != nil {
		return commandFailure(path, "--version", err)
	}
	found, ok := parseVersion(out)
	if !ok {
		return fmt.Errorf("could not read Claude Code's version from %s, which printed %q", path, bytes.TrimSpace(out))
	}
	needed, _ := parseVersion([]byte(MinClaudeVersion)) // a constant that parses
	if compareVersions(found, needed) < 0 {
		return fmt.Errorf("Claude Code %s is older than the %s the adapter needs", formatVersion(found), MinClaudeVersion) //nolint:staticcheck // the message starts with the name Claude Code
	}
	return nil
}

// CheckClaudeLogin runs the claude command at path with auth status --json in folder and the
// environment env, and fails unless Claude Code is logged in to a claude.ai subscription
// and says so within CheckTimeout.
func CheckClaudeLogin(ctx context.Context, path, folder string, env []string) error {
	return checkClaudeLogin(ctx, path, folder, env, CheckTimeout)
}

func checkClaudeLogin(ctx context.Context, path, folder string, env []string, limit time.Duration) error {
	out, err := runClaude(ctx, path, folder, env, "login check", limit, "auth", "status", "--json")
	var slow *slowCheckError
	if errors.As(err, &slow) {
		return err
	}
	var exitErr *exec.ExitError
	if err != nil && !errors.As(err, &exitErr) {
		return commandFailure(path, "auth status", err)
	}
	printed := bytes.TrimSpace(out)
	var status struct {
		LoggedIn    *bool   `json:"loggedIn"`
		AuthMethod  *string `json:"authMethod"`
		APIProvider *string `json:"apiProvider"`
	}
	if json.Unmarshal(printed, &status) != nil {
		if exitErr != nil {
			return fmt.Errorf("claude auth status at %s failed with %w and printed %q", path, exitErr, printed)
		}
		return fmt.Errorf("could not read Claude Code's login status from %s, which printed %q", path, printed)
	}
	switch {
	case status.LoggedIn == nil:
		return errors.New("Claude Code's login status has no loggedIn field") //nolint:staticcheck // the message starts with the name Claude Code
	case !*status.LoggedIn:
		return errors.New("Claude Code is not logged in. Log in to Claude Code in a terminal, then start the session again") //nolint:staticcheck // the message starts with the name Claude Code
	case exitErr != nil:
		return fmt.Errorf("claude auth status at %s failed with %w", path, exitErr)
	case status.AuthMethod == nil:
		return errors.New("Claude Code's login status has no authMethod field") //nolint:staticcheck // the message starts with the name Claude Code
	case status.APIProvider == nil:
		return errors.New("Claude Code's login status has no apiProvider field") //nolint:staticcheck // the message starts with the name Claude Code
	case *status.AuthMethod != "claude.ai":
		method, ok := loginMethods[*status.AuthMethod]
		if !ok {
			method = "another login"
		}
		return fmt.Errorf("Claude Code would use %s (authMethod %q, apiProvider %q) rather than your claude.ai subscription", method, *status.AuthMethod, *status.APIProvider) //nolint:staticcheck // the message starts with the name Claude Code
	case *status.APIProvider != "firstParty":
		return fmt.Errorf("Claude Code would use the API provider %q rather than your claude.ai subscription", *status.APIProvider) //nolint:staticcheck // the message starts with the name Claude Code
	}
	return nil
}

func runClaude(ctx context.Context, path, folder string, env []string, check string, limit time.Duration, args ...string) ([]byte, error) {
	limited, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	cmd := exec.CommandContext(limited, path, args...) //nolint:gosec // the claude command the service was given
	cmd.Dir = folder
	cmd.Env = append([]string{}, env...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = time.Second
	out, err := cmd.Output()
	if err != nil && ctx.Err() == nil && errors.Is(limited.Err(), context.DeadlineExceeded) {
		return out, &slowCheckError{check: check, limit: limit}
	}
	return out, err
}

func commandFailure(path, command string, err error) error {
	if errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("Claude Code was not found at %s", path) //nolint:staticcheck // the message starts with the name Claude Code
	}
	return fmt.Errorf("claude %s at %s failed: %w", command, path, err)
}

type version [3]int

func parseVersion(out []byte) (version, bool) {
	line, _, _ := strings.Cut(string(out), "\n")
	fields := strings.Fields(line)
	if len(fields) == 0 {
		return version{}, false
	}
	parts := strings.Split(fields[0], ".")
	if len(parts) != len(version{}) {
		return version{}, false
	}
	var v version
	for i, part := range parts {
		n, err := strconv.Atoi(part)
		if err != nil || n < 0 || strconv.Itoa(n) != part {
			return version{}, false
		}
		v[i] = n
	}
	return v, true
}

func compareVersions(a, b version) int {
	for i := range a {
		if a[i] != b[i] {
			return a[i] - b[i]
		}
	}
	return 0
}

func formatVersion(v version) string {
	return fmt.Sprintf("%d.%d.%d", v[0], v[1], v[2])
}
