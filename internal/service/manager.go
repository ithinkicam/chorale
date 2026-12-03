package service

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"sync"
	"time"
)

// SessionInfo is how a session appears in the list of sessions.
type SessionInfo struct {
	Session string `json:"session"`
	Folder  string `json:"folder"`
	State   State  `json:"state"`
	LastSeq int64  `json:"lastSeq"`
}

type entry struct {
	session *Session
	log     *EventLog
	created time.Time
}

// Manager holds the service's sessions and answers the client API's requests about them.
type Manager struct {
	mu       sync.Mutex
	sessions map[string]*entry
}

// NewManager returns a manager with no sessions.
func NewManager() *Manager {
	return &Manager{sessions: make(map[string]*entry)}
}

// Start starts a session in folder.
func (m *Manager) Start(_ context.Context, _ string) (string, error) {
	return "", errors.New("starting a session is not available in this version")
}

// List returns every session, newest first.
func (m *Manager) List() []SessionInfo {
	m.mu.Lock()
	entries := make([]*entry, 0, len(m.sessions))
	for _, e := range m.sessions {
		entries = append(entries, e)
	}
	m.mu.Unlock()
	sort.Slice(entries, func(i, j int) bool {
		if !entries[i].created.Equal(entries[j].created) {
			return entries[i].created.After(entries[j].created)
		}
		return entries[i].session.id < entries[j].session.id
	})
	infos := make([]SessionInfo, 0, len(entries))
	for _, e := range entries {
		infos = append(infos, SessionInfo{
			Session: e.session.id,
			Folder:  e.session.folder,
			State:   e.session.State(),
			LastSeq: e.log.LastSeq(),
		})
	}
	return infos
}

// Prompt sends text to the session as its next prompt.
func (m *Manager) Prompt(session, text string) error {
	e, err := m.lookup(session)
	if err != nil {
		return err
	}
	return e.session.Prompt(text)
}

// Cancel cancels the session's turn.
func (m *Manager) Cancel(session string) error {
	e, err := m.lookup(session)
	if err != nil {
		return err
	}
	return e.session.Cancel()
}

// Stop stops the session.
func (m *Manager) Stop(session string) error {
	e, err := m.lookup(session)
	if err != nil {
		return err
	}
	return e.session.Stop()
}

// Subscribe queues response on o, then every event of the session after after, then each new one.
func (m *Manager) Subscribe(o *Outbox, session string, after int64, response []byte) error {
	e, err := m.lookup(session)
	if err != nil {
		return err
	}
	e.log.Subscribe(o, after, response)
	return nil
}

// Unsubscribe stops the session's events reaching o, then queues response on it.
func (m *Manager) Unsubscribe(o *Outbox, session string, response []byte) error {
	e, err := m.lookup(session)
	if err != nil {
		return err
	}
	e.log.Unsubscribe(o, response)
	return nil
}

// Approvals returns every waiting permission request, oldest first.
func (m *Manager) Approvals() []Approval {
	approvals := []Approval{}
	for _, e := range m.entries() {
		approvals = append(approvals, e.session.Approvals()...)
	}
	return approvals
}

// Answer answers the permission request with option.
func (m *Manager) Answer(request, option string) error {
	for _, e := range m.entries() {
		err := e.session.Answer(request, option)
		var serr *Error
		if errors.As(err, &serr) && serr.Code == CodeNoRequest {
			continue
		}
		return err
	}
	return &Error{Code: CodeNoRequest, Message: fmt.Sprintf("No permission request has the identifier %s.", request)}
}

// AdapterProcesses returns the process identifiers of the running adapters.
func (m *Manager) AdapterProcesses() []int {
	return nil
}

func (m *Manager) entries() []*entry {
	m.mu.Lock()
	defer m.mu.Unlock()
	entries := make([]*entry, 0, len(m.sessions))
	for _, e := range m.sessions {
		entries = append(entries, e)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].created.Before(entries[j].created) })
	return entries
}

func (m *Manager) lookup(session string) (*entry, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.sessions[session]
	if !ok {
		return nil, &Error{Code: CodeNoSession, Message: fmt.Sprintf("No session has the identifier %s.", session)}
	}
	return e, nil
}
