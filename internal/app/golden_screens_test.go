package app_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
	"github.com/ithinkicam/chorale/internal/theme"
)

// goldenFolder makes a project folder under the test's temporary folder whose path ends in a
// fixed chain of names longer than the widest header, so the part of the path the header shows
// is the same on every run and every machine.
func goldenFolder(t *testing.T) string {
	t.Helper()
	path := t.TempDir()
	for range 7 {
		path = filepath.Join(path, "chorale-golden-folder")
	}
	path = filepath.Join(path, "project")
	if err := os.MkdirAll(path, 0o700); err != nil {
		t.Fatal(err)
	}
	return path
}

const goldenScript = `{"prompts": [{"steps": [
	{"reply": "Done. The note is changed."},
	{"tool_call": {"id": "c1", "title": "Edit notes.txt", "kind": "edit", "status": "completed",
		"content": [{"type": "diff", "path": "/p/notes.txt", "oldText": "a\nb\n", "newText": "a\nc\n"}]}}]}]}`

// goldenSession opens a session with a reply and an edit, and waits until both are on screen.
func goldenSession(t *testing.T, opts termtest.Options, th theme.Theme) *termtest.App {
	t.Helper()
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: goldenScript, Folder: goldenFolder(t)})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: opts, Folder: svc.Folder, Theme: th})
	a.WaitForText("✓ ready")
	svc.Prompt(t, id, "change the note")
	a.WaitForText("+ c")
	a.WaitFor("the turn to have ended", func(screen string) bool {
		return strings.HasPrefix(strings.SplitN(screen, "\n", 4)[2], "✓ ready")
	})
	return a
}

func requireHeaderAndRule(t *testing.T, a *termtest.App) {
	t.Helper()
	lines := a.Lines()
	if lines[0] != "project" || !strings.HasPrefix(lines[2], "✓ ready") || !strings.HasPrefix(lines[3], "────") {
		t.Errorf("the header reads %q, %q, %q and %q, want the folder, its path, \"✓ ready\" and a rule", lines[0], lines[1], lines[2], lines[3])
	}
}

func TestSessionScreenSnapshotAt60By20(t *testing.T) {
	a := goldenSession(t, screen60x20, theme.Terminal())
	requireHeaderAndRule(t, a)
	a.RequireGolden()
}

func TestSessionScreenSnapshotInTheContrastTheme(t *testing.T) {
	a := goldenSession(t, screen60x20, theme.Contrast())
	requireHeaderAndRule(t, a)
	a.RequireGolden()
}

func TestSessionScreenSnapshotWithColourOff(t *testing.T) {
	opts := screen60x20
	opts.NoColor = true
	a := goldenSession(t, opts, theme.Terminal())
	requireHeaderAndRule(t, a)
	a.RequireGolden()
}

func TestSessionScreenSnapshotAt120By30(t *testing.T) {
	a := goldenSession(t, termtest.Options{Width: 120, Height: 30}, theme.Terminal())
	requireHeaderAndRule(t, a)
	a.RequireGolden()
}
func goldenReader(t *testing.T, opts termtest.Options, th theme.Theme) *termtest.App {
	t.Helper()
	a := goldenSession(t, opts, th)
	a.Send(ctrlO())
	a.WaitForText("Tool call 1 of 1")
	return a
}

func TestReaderSnapshotAt60By20(t *testing.T) {
	a := goldenReader(t, screen60x20, theme.Terminal())
	a.RequireGolden()
}

func TestReaderSnapshotInTheContrastTheme(t *testing.T) {
	a := goldenReader(t, screen60x20, theme.Contrast())
	a.RequireGolden()
}

func TestReaderSnapshotWithColourOff(t *testing.T) {
	opts := screen60x20
	opts.NoColor = true
	a := goldenReader(t, opts, theme.Terminal())
	a.RequireGolden()
}

// goldenRequest opens a session whose fake agent asks to approve a plan, and waits until the
// request is on screen with the header saying it needs the user.
func goldenRequest(t *testing.T, opts termtest.Options, th theme.Theme) *termtest.App {
	t.Helper()
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: planScript, Folder: goldenFolder(t)})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: opts, Folder: svc.Folder, Theme: th})
	a.WaitForText("✓ ready")
	svc.PromptWithoutWaiting(t, id, "plan it")
	a.WaitForText("▶ 1  Yes, and use auto mode (allow always)")
	a.WaitFor("the header to say it needs the user", func(screen string) bool {
		return strings.HasPrefix(strings.SplitN(screen, "\n", 4)[2], "⚑ needs you")
	})
	return a
}

func TestPermissionBoxSnapshotAt60By20(t *testing.T) {
	a := goldenRequest(t, screen60x20, theme.Terminal())
	a.RequireGolden()
}

func TestPermissionBoxSnapshotInTheContrastTheme(t *testing.T) {
	a := goldenRequest(t, screen60x20, theme.Contrast())
	a.RequireGolden()
}

func TestPermissionBoxSnapshotWithColourOff(t *testing.T) {
	opts := screen60x20
	opts.NoColor = true
	a := goldenRequest(t, opts, theme.Terminal())
	a.RequireGolden()
}
