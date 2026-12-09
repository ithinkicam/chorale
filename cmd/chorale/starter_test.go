package main

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func touch(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func copiedAdapter(home string) string {
	return filepath.Join(home, "Library", "Application Support", "Chorale", "adapters", "claude-agent-acp", "node_modules", ".bin", "claude-agent-acp")
}

func checkoutAdapter(repo string) string {
	return filepath.Join(repo, "adapters", "claude-agent-acp", "node_modules", ".bin", "claude-agent-acp")
}

func TestTheDefaultAdapterIsTheLaunchAgentsCopyWhenItExists(t *testing.T) {
	home, repo := t.TempDir(), t.TempDir()
	touch(t, copiedAdapter(home))
	touch(t, checkoutAdapter(repo))

	got := defaultAdapter(home, filepath.Join(repo, "bin", "chorale"))

	if got != copiedAdapter(home) {
		t.Errorf("the default adapter is %q, want the copy %q", got, copiedAdapter(home))
	}
}

func TestTheDefaultAdapterFallsBackToTheCheckoutHoldingTheExecutable(t *testing.T) {
	home, repo := t.TempDir(), t.TempDir()
	touch(t, checkoutAdapter(repo))

	got := defaultAdapter(home, filepath.Join(repo, "bin", "chorale"))

	if got != checkoutAdapter(repo) {
		t.Errorf("the default adapter is %q, want the checkout's %q", got, checkoutAdapter(repo))
	}
}

func TestTheDefaultAdapterNamesTheCopyWhenThereIsNoCheckout(t *testing.T) {
	home := t.TempDir()

	got := defaultAdapter(home, filepath.Join(t.TempDir(), "chorale"))

	if got != copiedAdapter(home) {
		t.Errorf("the default adapter is %q, want the copy's path %q", got, copiedAdapter(home))
	}
}

func TestTheDefaultClaudeIsInTheLocalBinFolder(t *testing.T) {
	if got, want := defaultClaude("/Users/x"), "/Users/x/.local/bin/claude"; got != want {
		t.Errorf("the default claude is %q, want %q", got, want)
	}
}

func TestAMissingAdapterIsTheStartsFailure(t *testing.T) {
	dir := t.TempDir()
	claude := filepath.Join(dir, "claude")
	touch(t, claude)
	missing := filepath.Join(dir, "no-adapter")

	err := serviceStarter{executable: filepath.Join(dir, "chorale"), adapter: missing, claude: claude}.Start()

	if err == nil || !strings.Contains(err.Error(), "the adapter isn't at "+missing) || !strings.Contains(err.Error(), "make adapters") {
		t.Errorf("the start's error is %v, want it to name the adapter's path and say to run make adapters", err)
	}
}

func TestAMissingClaudeIsTheStartsFailure(t *testing.T) {
	dir := t.TempDir()
	adapter := filepath.Join(dir, "adapter")
	touch(t, adapter)
	missing := filepath.Join(dir, "no-claude")

	err := serviceStarter{executable: filepath.Join(dir, "chorale"), adapter: adapter, claude: missing}.Start()

	if err == nil || !strings.Contains(err.Error(), "Claude Code isn't at "+missing) || !strings.Contains(err.Error(), "--claude") {
		t.Errorf("the start's error is %v, want it to name Claude Code's path and the --claude flag", err)
	}
}

func TestTheStarterRunsServeWithBothPaths(t *testing.T) {
	dir := t.TempDir()
	adapter, claude := filepath.Join(dir, "adapter"), filepath.Join(dir, "claude")
	touch(t, adapter)
	touch(t, claude)
	record := filepath.Join(dir, "args.txt")
	executable := filepath.Join(dir, "chorale")
	if err := os.WriteFile(executable, []byte("#!/bin/sh\nprintf '%s\\n' \"$@\" > '"+record+"'\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := (serviceStarter{executable: executable, adapter: adapter, claude: claude}).Start(); err != nil {
		t.Fatalf("starting: %v", err)
	}

	want := "serve\n--adapter\n" + adapter + "\n--claude\n" + claude + "\n"
	deadline := time.Now().Add(5 * time.Second)
	for {
		got, err := os.ReadFile(record)
		if err == nil && string(got) == want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("the executable was run with %q (%v), want %q", got, err, want)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestChoraleNeedsAbsolutePathsForItsAdapterAndClaudeFlags(t *testing.T) {
	for _, flag := range []string{"--adapter", "--claude"} {
		var stdout, stderr strings.Builder

		code := run([]string{flag, "relative/path"}, &stdout, &stderr)

		if code != 2 || !strings.Contains(stderr.String(), flag+" needs an absolute path") {
			t.Errorf("%s with a relative path gave exit code %d and %q, want 2 and a message about an absolute path", flag, code, stderr.String())
		}
	}
}

func TestTheStartedServiceLeavesChoralesProcessGroup(t *testing.T) {
	dir := t.TempDir()
	adapter, claude := filepath.Join(dir, "adapter"), filepath.Join(dir, "claude")
	touch(t, adapter)
	touch(t, claude)
	record := filepath.Join(dir, "group.txt")
	executable := filepath.Join(dir, "chorale")
	if err := os.WriteFile(executable, []byte("#!/bin/sh\nps -o pgid= -p $$ > '"+record+"'\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := (serviceStarter{executable: executable, adapter: adapter, claude: claude}).Start(); err != nil {
		t.Fatalf("starting: %v", err)
	}

	deadline := time.Now().Add(5 * time.Second)
	for {
		got, err := os.ReadFile(record)
		if group := strings.TrimSpace(string(got)); err == nil && group != "" {
			if group == strconv.Itoa(syscall.Getpgrp()) {
				t.Errorf("the started service is in chorale's process group %s, want one of its own", group)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("the executable recorded no process group: %v", err)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
