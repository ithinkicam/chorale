package e2e

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

const ctrlCTwice = "\x03\x03"

func TestQuittingRestoresTheTerminal(t *testing.T) {
	term := startWithService(t, termtest.Options{Width: 60, Height: 20})
	screen := term.Screen()

	term.WaitForText("No sessions yet.")
	if !screen.ModeOn(termtest.ModeAltScreen) {
		t.Fatal("the session list is showing, but not on the alternate screen")
	}

	term.Send(ctrlCTwice)
	defer func() { t.Logf("modes turned on during the run: %v", screen.ModesTurnedOn()) }()

	if code := term.Wait(); code != 0 {
		t.Errorf("exit status %d, want 0", code)
	}
	if left := screen.ModesLeftOn(); len(left) != 0 {
		t.Errorf("modes left on after quitting: %v, want none (turned on during the run: %v)",
			left, screen.ModesTurnedOn())
	}
	if _, _, visible := screen.Cursor(); !visible {
		t.Error("the cursor is hidden after quitting")
	}
}

func TestTheServiceOutlivesChorale(t *testing.T) {
	folder, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	env := newServiceEnv(t)
	env.TrustFolders(t, folder)
	claude := env.Claude.Path()
	adapter := filepath.Join(t.TempDir(), "adapter")
	wrapper := "#!/bin/sh\nexec '" + fakeAgent + "' '" + env.agentScript(t) + "' \"$@\"\n"
	if err := os.WriteFile(adapter, []byte(wrapper), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { stopServicesRunning(claude) })
	term := termtest.Start(t, chorale, termtest.Options{
		Width: 60, Height: 20,
		Args: []string{"--adapter", adapter, "--claude", claude},
		Env:  []string{"HOME=" + env.Home},
	})
	term.WaitForText("No sessions yet.")
	term.Send("hello")
	term.WaitForText("hello")
	term.Send("\r")
	term.WaitForCondition("the prompt to be sent, under \"you\"", func() bool {
		for _, line := range term.Screen().Lines() {
			if strings.TrimSpace(line) == "you" {
				return true
			}
		}
		return false
	})

	term.Send(ctrlCTwice)
	term.Wait()

	ctx, cancel := context.WithTimeout(context.Background(), serviceWait)
	defer cancel()
	c, err := api.Dial(ctx, env.SocketPath())
	if err != nil {
		t.Fatalf("the service isn't there after chorale quit: %v", err)
	}
	defer func() { _ = c.Close() }() // a probe connection
	var result struct {
		Sessions []service.SessionInfo `json:"sessions"`
	}
	for {
		if err := c.Call(ctx, "session.list", nil, &result); err != nil {
			t.Fatalf("listing the sessions: %v", err)
		}
		if len(result.Sessions) == 1 && result.Sessions[0].State == service.StateReady {
			return
		}
		if len(result.Sessions) != 1 || result.Sessions[0].State != service.StateStarting && result.Sessions[0].State != service.StateWorking || ctx.Err() != nil {
			t.Fatalf("the service holds %v, want one session that is running and becomes ready", result.Sessions)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// stopServicesRunning ends the chorale serve processes started with the given claude command.
func stopServicesRunning(claude string) {
	out, err := exec.Command("pgrep", "-f", claude).Output()
	if err != nil {
		return
	}
	for _, field := range strings.Fields(string(out)) {
		if pid, err := strconv.Atoi(field); err == nil {
			_ = syscall.Kill(pid, syscall.SIGTERM) // the test is over with it
		}
	}
}
