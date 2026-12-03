package service

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestASessionCantStartOnceShutdownBegins(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolving the temporary folder: %v", err)
	}
	folder := filepath.Join(home, "project")
	if err := os.Mkdir(folder, 0o700); err != nil {
		t.Fatalf("creating %s: %v", folder, err)
	}
	config := `{"projects": {"` + folder + `": {"hasTrustDialogAccepted": true}}}`
	if err := os.WriteFile(filepath.Join(home, ".claude.json"), []byte(config), 0o600); err != nil {
		t.Fatalf("writing .claude.json: %v", err)
	}
	missing := filepath.Join(home, "missing")
	m := NewManager(Config{Dir: filepath.Join(home, "service"), Home: home, Adapter: missing, Claude: missing})

	m.Shutdown()
	id, err := m.Start(context.Background(), folder)

	if err == nil || !strings.Contains(err.Error(), "shutting down") {
		t.Errorf("Start after Shutdown returned %q and %v, want an error saying the service is shutting down", id, err)
	}
	if got := m.List(); len(got) != 0 {
		t.Errorf("the manager lists %+v, want no session", got)
	}
}
