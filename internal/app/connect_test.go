package app_test

import (
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

var screen60x20 = termtest.Options{Width: 60, Height: 20}

func TestOnlyAStoppedSession(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	svc.StopSession(t, id)

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})

	a.WaitForText("No session is running.")
	if strings.Contains(a.Text(), "No sessions yet.") {
		t.Errorf("the screen shows \"No sessions yet.\" as well:\n%s", a.Text())
	}
}

func statusLine(a *termtest.App) string {
	lines := a.Lines()
	return strings.TrimSpace(lines[len(lines)-2])
}

func TestNoSessionAtAll(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{})

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})

	a.WaitForText("No sessions yet.")
	if status := statusLine(a); status != "" {
		t.Errorf("the status row is %q, want it empty", status)
	}
}
