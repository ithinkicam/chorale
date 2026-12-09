package app_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

func TestBellForAPermissionRequest(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "working")
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [
		{"wait_for_file": "`+gate+`"},
		{"permission": {"tool_call": "c1", "title": "rm notes.txt", "options": [
			{"id": "yes", "name": "Yes", "kind": "allow_once"},
			{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("♪ working")
	before := a.Bells()
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	a.WaitForText("⚑ Claude asks permission")

	a.WaitFor("a bell", func(string) bool { return a.Bells() > before })
	if rung := a.Bells() - before; rung != 1 {
		t.Errorf("Chorale wrote %d bell characters for the request, want 1", rung)
	}
}

func TestBellWhenATurnEnds(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "working")
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"wait_for_file": "`+gate+`"}, {"reply": "Done."}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("♪ working")
	before := a.Bells()
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	a.WaitForText("Done.")

	a.WaitFor("a bell", func(string) bool { return a.Bells() > before })
	a.WaitForText("✓ ready")
	if rung := a.Bells() - before; rung != 1 {
		t.Errorf("Chorale wrote %d bell characters for the turn's end, want 1", rung)
	}
}

func TestBellWhenTheSessionFails(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "working")
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"wait_for_file": "`+gate+`"}, {"exit": 3}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("♪ working")
	before := a.Bells()
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	a.WaitForText("✗ The session failed.")

	a.WaitFor("a bell", func(string) bool { return a.Bells() > before })
	if rung := a.Bells() - before; rung != 1 {
		t.Errorf("Chorale wrote %d bell characters for the failure, want 1", rung)
	}
}

func TestNoBellForAReplayedSession(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: `{"prompts": [
		{"steps": [{"reply": "First done."}]},
		{"steps": [{"permission": {"tool_call": "c1", "title": "rm notes.txt", "options": [
			{"id": "yes", "name": "Yes", "kind": "allow_once"},
			{"id": "no", "name": "No", "kind": "reject_once"}]}}, {"reply": "Second done."}]}]}`})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	svc.Prompt(t, id, "one")
	svc.PromptWithoutWaiting(t, id, "two")
	svc.WaitForState(t, id, service.StateWaitingForApproval)
	other := svc.Dial(t)
	var waiting struct {
		Approvals []service.Approval `json:"approvals"`
	}
	if err := other.Call(context.Background(), "approvals.list", nil, &waiting); err != nil || len(waiting.Approvals) != 1 {
		t.Fatalf("approvals.list returned %v and %d requests, want one", err, len(waiting.Approvals))
	}
	if err := other.Call(context.Background(), "approvals.answer", map[string]string{"request": waiting.Approvals[0].Request, "option": "yes"}, nil); err != nil {
		t.Fatalf("the other client's answer returned %v", err)
	}
	svc.WaitForState(t, id, service.StateReady)

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: svc.Folder})

	a.WaitForText("Second done.")
	if rung := a.Bells(); rung != 0 {
		t.Errorf("Chorale wrote %d bell characters for the replay, want none", rung)
	}
}
