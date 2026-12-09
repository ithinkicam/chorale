package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"

	"github.com/ithinkicam/chorale/internal/launchd"
)

const adapterRelative = "adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp"

// serviceStarter starts chorale serve, so that it outlives the chorale that started it.
type serviceStarter struct {
	executable, adapter, claude string
}

// defaultAdapter returns the launch agent's copy of the adapter when it exists, and otherwise the
// adapter in the checkout that holds the executable, found by walking up from the executable.
// With no checkout, it returns the copy's path.
func defaultAdapter(home, executable string) string {
	copied := launchd.NewAgent(home, filepath.Join("/", "node_modules", ".bin", "claude-agent-acp"), "").CopiedAdapter()
	if _, err := os.Stat(copied); err == nil {
		return copied
	}
	for dir := filepath.Dir(executable); ; dir = filepath.Dir(dir) {
		if info, err := os.Stat(filepath.Join(dir, "adapters", "claude-agent-acp")); err == nil && info.IsDir() {
			return filepath.Join(dir, filepath.FromSlash(adapterRelative))
		}
		if dir == filepath.Dir(dir) {
			return copied
		}
	}
}

func defaultClaude(home string) string {
	return filepath.Join(home, ".local", "bin", "claude")
}

// Start runs chorale serve in a session of its own with its output discarded, and doesn't wait for it.
func (s serviceStarter) Start() error {
	if _, err := os.Stat(s.adapter); err != nil {
		return fmt.Errorf("the adapter isn't at %s. Run make adapters in the Chorale repo.", s.adapter) //nolint:revive,staticcheck // the message is shown to people, as sentences
	}
	if _, err := os.Stat(s.claude); err != nil {
		return fmt.Errorf("Claude Code isn't at %s. Install it there, or give its path with --claude.", s.claude) //nolint:revive,staticcheck // the message is shown to people, as sentences
	}
	cmd := exec.Command(s.executable, "serve", "--adapter", s.adapter, "--claude", s.claude) //nolint:gosec // Chorale runs its own executable with the paths it was given
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}
