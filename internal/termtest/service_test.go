package termtest

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/service"
)

func list(t *testing.T, s *Service) []service.SessionInfo {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	var result struct {
		Sessions []service.SessionInfo `json:"sessions"`
	}
	if err := s.Dial(t).Call(ctx, "session.list", nil, &result); err != nil {
		t.Fatalf("session.list: %v", err)
	}
	return result.Sessions
}

func start(t *testing.T, s *Service) (string, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	var result struct {
		Session string `json:"session"`
	}
	err := s.Dial(t).Call(ctx, "session.start", map[string]string{"folder": s.Folder}, &result)
	return result.Session, err
}

func waitForState(t *testing.T, s *Service, state service.State) {
	t.Helper()
	deadline := time.Now().Add(DefaultTimeout)
	for {
		sessions := list(t, s)
		if len(sessions) == 1 && sessions[0].State == state {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("the sessions are %v, want one that is %s", sessions, state)
		}
		time.Sleep(pollInterval)
	}
}

func TestAServiceStartsWithNoSession(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	if sessions := list(t, s); len(sessions) != 0 {
		t.Errorf("the service holds %v, want no session", sessions)
	}
}

func TestAServiceTrustsItsProjectFolder(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	if _, err := start(t, s); err != nil {
		t.Fatalf("starting a session in the project folder %s: %v", s.Folder, err)
	}
	waitForState(t, s, service.StateReady)
}

func TestAServiceCanLeaveTheProjectFolderUntrusted(t *testing.T) {
	s := StartService(t, ServiceOptions{Untrusted: true})
	_, err := start(t, s)
	var refused *api.Error
	if !errors.As(err, &refused) || refused.Code != service.CodeUntrusted {
		t.Errorf("starting in the untrusted folder gave %v, want the error with code %d", err, service.CodeUntrusted)
	}
}

func TestAServiceRunsTheFakeAgentWithItsScript(t *testing.T) {
	s := StartService(t, ServiceOptions{Script: `{"session_id":"scripted-7"}`})
	id, err := start(t, s)
	if err != nil {
		t.Fatalf("session.start: %v", err)
	}
	c := s.Dial(t)
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	if err := c.Call(ctx, "session.subscribe", map[string]any{"session": id, "after": 0}, nil); err != nil {
		t.Fatalf("session.subscribe: %v", err)
	}
	for {
		e, err := c.Next(ctx)
		if err != nil {
			t.Fatalf("waiting for the session to be ready: %v", err)
		}
		if e.Kind == service.KindState && e.State == service.StateReady {
			if e.ACPSession != "scripted-7" {
				t.Errorf("the session's agent session is %q, want scripted-7 from the script", e.ACPSession)
			}
			break
		}
	}
	if rec := s.FakeAgentRecord(t); rec.Dir != s.Folder {
		t.Errorf("the fake agent ran in %q, want the project folder %q", rec.Dir, s.Folder)
	}
}
