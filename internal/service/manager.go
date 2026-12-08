package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"

	"github.com/ithinkicam/chorale/internal/acpclient"
	"github.com/ithinkicam/chorale/internal/content"
)

// StartTimeout bounds starting the adapter's ACP session, from initialize to the starting mode.
const StartTimeout = 30 * time.Second

// SessionInfo is how a session appears in the list of sessions.
type SessionInfo struct {
	Session string `json:"session"`
	Folder  string `json:"folder"`
	State   State  `json:"state"`
	LastSeq int64  `json:"lastSeq"`
}

// Config is what the manager needs to start sessions.
type Config struct {
	// Dir is the service's folder.
	Dir string
	// Home is the folder whose .claude.json says which folders are trusted, unless Env sets CLAUDE_CONFIG_DIR.
	Home string
	// Adapter and AdapterArgs are the adapter's command.
	Adapter     string
	AdapterArgs []string
	// Claude is the absolute path of the claude command.
	Claude string
	// Env is the service's own environment.
	Env []string
	// Log receives the service's log lines. Nil discards them.
	Log *log.Logger
	// Now gives the time. Nil means time.Now.
	Now func() time.Time
}

type entry struct {
	session    *Session
	log        *EventLog
	transcript *Transcript
	adapter    *adapterGroup
	created    time.Time
	folder     string
	// past is the transcript of a session from an earlier run, and pastSeq is its last event's number.
	past    string
	pastSeq int64
}

func (e *entry) lastSeq() int64 {
	if e.past != "" {
		return e.pastSeq
	}
	return e.log.LastSeq()
}

// Manager holds the service's sessions and answers the client API's requests about them.
type Manager struct {
	cfg Config

	mu       sync.Mutex
	sessions map[string]*entry
	closing  bool
	runs     sync.WaitGroup
}

// NewManager returns a manager with no sessions.
func NewManager(cfg Config) *Manager {
	if cfg.Log == nil {
		cfg.Log = log.New(io.Discard, "", 0)
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Manager{cfg: cfg, sessions: make(map[string]*entry)}
}

// Start checks folder, creates a session there and returns its identifier. The adapter starts in the background.
func (m *Manager) Start(_ context.Context, folder string) (string, error) {
	if err := checkFolder(folder); err != nil {
		return "", err
	}
	resolved, err := TrustedFolder(ClaudeConfigFolder(m.cfg.Env, m.cfg.Home), folder)
	if err != nil {
		var untrusted *UntrustedFolderError
		if errors.As(err, &untrusted) {
			return "", &Error{Code: CodeUntrusted, Message: err.Error() + "."}
		}
		return "", err
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closing {
		return "", errors.New("the service is shutting down, so it starts no new session")
	}
	for _, e := range m.sessions {
		if !e.session.State().final() {
			return "", &Error{Code: CodeSessionRunning, Message: fmt.Sprintf("A session is already running: %s.", e.session.id)}
		}
	}
	id, err := newSessionID(m.cfg.Now())
	if err != nil {
		return "", err
	}
	created := m.cfg.Now().UTC()
	transcript, err := CreateTranscript(m.cfg.Dir, Header{Session: id, Folder: folder, Created: created})
	if err != nil {
		return "", fmt.Errorf("the transcript could not be created: %w", err)
	}
	e := &entry{log: NewEventLog(id, transcript, m.cfg.Now), transcript: transcript, adapter: &adapterGroup{}, created: created, folder: resolved}
	run := &acpRun{}
	e.session = newSession(id, folder, e.log, sessionDeps{
		Prompt:      run.prompt,
		Cancel:      run.cancel,
		StopAdapter: e.adapter.stop,
		Log:         func(message string) { m.cfg.Log.Printf("%s: %s", id, message) },
	})
	m.sessions[id] = e
	m.cfg.Log.Printf("%s: starting in %s", id, folder)
	m.runs.Go(func() { m.run(e, run) })
	return id, nil
}

func (m *Manager) run(e *entry, run *acpRun) {
	s := e.session
	ctx := s.Context()
	env := AdapterEnvironment(m.cfg.Env, m.cfg.Claude)
	fail := func(err error) {
		m.cfg.Log.Printf("%s: failed: %v", s.id, err)
		s.Fail(sentence(err.Error()))
		e.adapter.stop()
	}
	if err := CheckClaudeVersion(ctx, m.cfg.Claude, env); err != nil {
		fail(err)
		return
	}
	if err := CheckClaudeLogin(ctx, m.cfg.Claude, e.folder, env); err != nil {
		fail(err)
		return
	}
	proc, err := e.adapter.start(s.id, m.cfg.Adapter, m.cfg.AdapterArgs, e.folder, env, m.cfg.Log)
	if errors.Is(err, errAdapterStopped) {
		return
	}
	if err != nil {
		fail(err)
		return
	}
	go func() {
		<-proc.exited
		message, asked := proc.exitMessage()
		if asked {
			return
		}
		m.cfg.Log.Printf("%s: %s", s.id, message)
		s.Exited(message)
		proc.endGroup()
	}()

	startCtx, cancel := context.WithTimeout(ctx, StartTimeout)
	defer cancel()
	client, info, err := acpclient.Connect(startCtx, proc.stdin, proc.stdout, &handler{session: s, log: m.cfg.Log}, e.folder)
	if err != nil {
		if errors.Is(startCtx.Err(), context.DeadlineExceeded) {
			err = fmt.Errorf("Claude Code did not start in time: its adapter took longer than %v to start", StartTimeout) //nolint:staticcheck // the message starts with the name Claude Code
		} else if message, ok := unaskedExit(proc); ok {
			err = errors.New(message)
		}
		fail(err)
		return
	}
	run.set(client)
	s.Ready(info.ACPSession, info.AdapterVersion)
	m.cfg.Log.Printf("%s: ready", s.id)

	select {
	case <-client.Done():
	case <-ctx.Done():
		return
	}
	select {
	case <-proc.exited:
		return
	case <-ctx.Done():
		return
	case <-time.After(exitWait):
	}
	m.cfg.Log.Printf("%s: %s", s.id, lostConnectionMessage)
	s.Fail(lostConnectionMessage)
	e.adapter.stop()
}

// lostConnectionMessage is how a session fails when its connection to a running adapter closes.
const lostConnectionMessage = "Chorale lost its connection to Claude Code."

// Restore lists the sessions in the transcripts of earlier runs, ending any that a run left unfinished.
func (m *Manager) Restore() {
	dirs, err := os.ReadDir(filepath.Join(m.cfg.Dir, "sessions"))
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			m.cfg.Log.Printf("the earlier sessions could not be read: %v", err)
		}
		return
	}
	for _, d := range dirs {
		if !d.IsDir() {
			continue
		}
		if err := m.restore(d.Name()); err != nil {
			m.cfg.Log.Printf("%s: the transcript could not be read: %v", d.Name(), err)
		}
	}
}

func (m *Manager) restore(id string) error {
	path := TranscriptPath(m.cfg.Dir, id)
	sum, err := RecoverTranscript(path, m.cfg.Now)
	if err != nil {
		return err
	}
	l := NewEventLog(sum.Session, nil, m.cfg.Now)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sessions[sum.Session] = &entry{
		session: endedSession(sum.Session, sum.Folder, sum.State, l),
		log:     l,
		adapter: &adapterGroup{},
		created: sum.Created,
		past:    path,
		pastSeq: sum.LastSeq,
	}
	return nil
}

// shutdownWait bounds each of Shutdown's waits.
const shutdownWait = StopGrace + killWait + time.Second

// Shutdown refuses new sessions from then on, stops every session that hasn't ended, waits for
// every session's start and every adapter's process group to end, and closes the transcripts.
func (m *Manager) Shutdown() {
	m.mu.Lock()
	m.closing = true
	m.mu.Unlock()
	var wg sync.WaitGroup
	for _, e := range m.entries() {
		wg.Go(func() {
			if err := e.session.Stop(); err == nil {
				m.cfg.Log.Printf("%s: stopped", e.session.id)
			}
		})
	}
	wg.Wait()
	if !waitWithin(&m.runs, shutdownWait) {
		m.cfg.Log.Printf("a session's start did not end in time")
	}
	for _, e := range m.entries() {
		wg.Go(func() {
			if !e.adapter.waitEnded(shutdownWait) {
				m.cfg.Log.Printf("%s: the adapter's process group did not end in time", e.session.id)
			}
		})
	}
	wg.Wait()
	for _, e := range m.entries() {
		if e.transcript == nil {
			continue
		}
		if err := e.transcript.Close(); err != nil {
			m.cfg.Log.Printf("%s: closing the transcript: %v", e.session.id, err)
		}
	}
}

// waitWithin waits up to limit for wg, and reports whether it finished.
func waitWithin(wg *sync.WaitGroup, limit time.Duration) bool {
	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	select {
	case <-done:
		return true
	case <-time.After(limit):
		return false
	}
}

// List returns every session, newest first.
func (m *Manager) List() []SessionInfo {
	entries := m.entries()
	sort.SliceStable(entries, func(i, j int) bool {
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
			LastSeq: e.lastSeq(),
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
	return m.SubscribeFrom(o, session, after, func(int64) []byte { return response })
}

// SubscribeFrom is Subscribe with a response built by respond from the number of the session's
// last event when the subscription began.
func (m *Manager) SubscribeFrom(o *Outbox, session string, after int64, respond func(lastSeq int64) []byte) error {
	e, err := m.lookup(session)
	if err != nil {
		return err
	}
	if e.past == "" {
		e.log.SubscribeFrom(o, after, respond)
		return nil
	}
	events, err := ReadTranscriptEvents(e.past)
	if err != nil {
		return fmt.Errorf("the transcript of %s could not be read: %w", session, err)
	}
	past, err := LoadEventLog(session, events, m.cfg.Now)
	if err != nil {
		return fmt.Errorf("the transcript of %s could not be read: %w", session, err)
	}
	past.ReplayFrom(o, after, respond)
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
	for _, e := range m.oldestFirst() {
		approvals = append(approvals, e.session.Approvals()...)
	}
	return approvals
}

// Answer answers the permission request with option.
func (m *Manager) Answer(request, option string) error {
	for _, e := range m.oldestFirst() {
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
	var pids []int
	for _, e := range m.entries() {
		if pid := e.adapter.pid(); pid != 0 {
			pids = append(pids, pid)
		}
	}
	return pids
}

func (m *Manager) entries() []*entry {
	m.mu.Lock()
	defer m.mu.Unlock()
	entries := make([]*entry, 0, len(m.sessions))
	for _, e := range m.sessions {
		entries = append(entries, e)
	}
	return entries
}

func (m *Manager) oldestFirst() []*entry {
	entries := m.entries()
	sort.SliceStable(entries, func(i, j int) bool {
		if !entries[i].created.Equal(entries[j].created) {
			return entries[i].created.Before(entries[j].created)
		}
		return entries[i].session.id < entries[j].session.id
	})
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

func checkFolder(folder string) error {
	if !filepath.IsAbs(folder) {
		return &Error{Code: CodeBadFolder, Message: fmt.Sprintf("The project folder %s is not an absolute path.", folder)}
	}
	info, err := os.Stat(folder)
	switch {
	case errors.Is(err, os.ErrNotExist):
		return &Error{Code: CodeBadFolder, Message: fmt.Sprintf("The project folder %s does not exist.", folder)}
	case err != nil:
		return &Error{Code: CodeBadFolder, Message: fmt.Sprintf("The project folder %s could not be read: %v.", folder, err)}
	case !info.IsDir():
		return &Error{Code: CodeBadFolder, Message: fmt.Sprintf("The project folder %s is not a folder.", folder)}
	}
	return nil
}

func newSessionID(now time.Time) (string, error) {
	b := make([]byte, 3)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return "s-" + now.UTC().Format("20060102-150405") + "-" + hex.EncodeToString(b), nil
}

// exitWait is how long a failed start or a closed connection waits to learn whether the adapter exited.
const exitWait = time.Second

// unaskedExit describes the adapter's exit if it exits within exitWait without being asked to.
func unaskedExit(proc *adapterProcess) (string, bool) {
	select {
	case <-proc.exited:
		message, asked := proc.exitMessage()
		return message, !asked
	case <-time.After(exitWait):
		return "", false
	}
}

func sentence(message string) string {
	if message == "" || message[len(message)-1] == '.' {
		return message
	}
	return message + "."
}

type acpRun struct {
	mu     sync.Mutex
	client *acpclient.Client
}

func (r *acpRun) set(c *acpclient.Client) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.client = c
}

func (r *acpRun) get() *acpclient.Client {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.client
}

func (r *acpRun) prompt(ctx context.Context, text string) TurnOutcome {
	c := r.get()
	if c == nil {
		return TurnOutcome{Lost: true}
	}
	reason, err := c.Prompt(ctx, text)
	var remote *acpclient.RemoteError
	switch {
	case errors.As(err, &remote):
		return TurnOutcome{Reason: ReasonError, Message: remote.Message}
	case err != nil:
		return TurnOutcome{Lost: true}
	}
	return TurnOutcome{Reason: reason}
}

func (r *acpRun) cancel() {
	c := r.get()
	if c == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), StopGrace)
	defer cancel()
	_ = c.Cancel(ctx) // a lost connection ends the turn on its own
}

type handler struct {
	session *Session
	log     *log.Logger
}

func (h *handler) Update(u acpclient.Update) {
	switch u.Kind {
	case acpclient.KindReply:
		h.session.Report(Event{Kind: KindReply, Text: content.Strip(u.Text)})
	case acpclient.KindThought:
		h.session.Report(Event{Kind: KindThought, Text: content.Strip(u.Text)})
	case acpclient.KindToolCall:
		h.session.ReportToolCall(Event{
			Kind:     KindToolCall,
			ToolCall: u.ToolCall.ID,
			Title:    u.ToolCall.Title,
			ToolKind: u.ToolCall.Kind,
			Status:   u.ToolCall.Status,
		}, u.Content, u.ContentChanged)
	case acpclient.KindPlan:
		entries := make([]PlanEntry, 0, len(u.Plan))
		for _, e := range u.Plan {
			entries = append(entries, PlanEntry{Text: content.Strip(e.Text), Status: e.Status})
		}
		h.session.Report(Event{Kind: KindPlan, Entries: entries})
	}
}

func (h *handler) RequestPermission(ctx context.Context, p acpclient.Permission) (string, bool) {
	in := PermissionInput{ToolCall: p.ToolCall, Title: p.Title, Content: p.Content}
	for _, o := range p.Options {
		in.Options = append(in.Options, Option{ID: o.ID, Name: o.Name, Kind: o.Kind})
	}
	return h.session.RequestPermission(ctx, in)
}

func (h *handler) Skipped(kind string) {
	h.log.Printf("%s: left out an update of kind %s", h.session.id, kind)
}
