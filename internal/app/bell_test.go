package app_test

import (
	"os"
	"path/filepath"
	"testing"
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
