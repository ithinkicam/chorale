package e2e

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/termtest"
)

func TestTheServiceRestarts(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = `{"prompts": [{"steps": [{"reply": "There are two files."}]}]}`
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	service := env.StartService(t)
	c := env.Connect(t)
	id, _ := startAndWait(t, c, folder, "ready")
	mustPrompt(t, c, id, "list the files")
	term := termtest.Start(t, chorale, termtest.Options{
		Width: 60, Height: 20,
		Args: []string{"--adapter", filepath.Join(t.TempDir(), "missing-adapter")},
		Env:  []string{"HOME=" + env.Home},
	})
	term.WaitForText("There are two files.")
	before := termtest.CountBells(term.Raw())

	service.Kill(t)

	term.WaitForText("Lost the connection to the Chorale service. Trying again.")
	term.WaitForText("✗ not connected")
	term.WaitForText("There are two files.")
	time.Sleep(3 * time.Second)
	env.StartService(t)

	term.WaitForText("■ The session stopped. The service restarted.")
	term.WaitForCondition("the header to say stopped", func() bool {
		return strings.Contains(term.Screen().Lines()[2], "■ stopped")
	})
	if rung := termtest.CountBells(term.Raw()) - before; rung != 1 {
		t.Errorf("chorale wrote %d bell characters for the catch-up, want 1", rung)
	}
}
