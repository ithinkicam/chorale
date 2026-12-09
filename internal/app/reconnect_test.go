package app_test

import (
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

func TestNothingIsShownTwiceAfterADroppedConnection(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: `{"prompts": [
		{"steps": [{"reply": "There are two files."}]},
		{"steps": [{"reply": "Now there are three."}]}]}`})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	svc.Prompt(t, id, "list the files")
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: svc.Folder, Proxy: true})
	a.WaitForText("There are two files.")

	a.Proxy.Drop()
	svc.Prompt(t, id, "list them again")

	a.WaitForText("Now there are three.")
	if n := strings.Count(a.Text(), "There are two files."); n != 1 {
		t.Errorf("the screen shows \"There are two files.\" %d times, want once:\n%s", n, a.Text())
	}
	a.WaitFor("the header to say ready", func(screen string) bool {
		return strings.HasPrefix(strings.SplitN(screen, "\n", 4)[2], "✓ ready")
	})
}
