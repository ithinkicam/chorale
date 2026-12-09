// Package app holds the Bubble Tea model for the whole of Chorale.
package app

import (
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/client"
	"github.com/ithinkicam/chorale/internal/editor"
	"github.com/ithinkicam/chorale/internal/screens"
	"github.com/ithinkicam/chorale/internal/screens/promptbox"
	"github.com/ithinkicam/chorale/internal/screens/session"
	"github.com/ithinkicam/chorale/internal/screens/sessionlist"
	"github.com/ithinkicam/chorale/internal/screens/toosmall"
	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/theme"
	"github.com/ithinkicam/chorale/internal/transcript"
)

// MinWidth and MinHeight are the smallest window Chorale draws its screens in.
const (
	MinWidth  = 60
	MinHeight = 20
)

const (
	startLimit = 5 * time.Second
	startPoll  = 100 * time.Millisecond
)

type startedMsg struct {
	number int
	err    error
}

// Starter starts the Chorale service in the background, and returns once it has been started.
type Starter interface {
	Start() error
}

// Config is what Chorale starts with: the project folder, the path of the
// service's socket, and the theme. A Config with no theme uses the terminal theme.
type Config struct {
	Folder string
	Socket string
	Theme  theme.Theme
	// Starter starts the service when nothing is listening. Nil means Chorale has no way to.
	Starter Starter
}

// Model is Chorale's top-level Bubble Tea model.
type Model struct {
	config        Config
	number        int
	client        *api.Client
	listMessage   string
	unreachable   bool
	downStatus    string
	firstPrompt   string
	sendWhenUp    bool
	sendFirst     bool
	sendQueued    bool
	unsent        bool
	escOnce       bool
	cancelling    bool
	stopOnce      bool
	queuedText    string
	replayEnd     int64
	subscribed    bool
	held          []service.Event
	lastSeq       int64
	reconnected   bool
	inFlight      bool
	unknown       bool
	pressed       string
	pressedFor    string
	startUntil    time.Time
	session       string
	folder        string
	transcript    *transcript.Transcript
	width, height int
	prompt        *editor.Editor
	method        ansi.Method
	pendingQuit   bool
	status        string
	top           int
	reading       bool
	readRequest   bool
	focusOnClose  bool
	readIndex     int
	readScroll    int
	scrolled      bool
	boxFocus      bool
	option        int
	asked         string
	scrollTop     int
}

const (
	askToQuit     = "Press Ctrl-C again to quit."
	promptCleared = "Prompt cleared. Ctrl-Z brings it back."
	copied        = "Copied."
	promptNotSent = "Your prompt wasn't sent. It's back in the box."
	cut           = "Cut."
	lostStatus    = "Lost the connection to the Chorale service. Trying again."
	askToCancel   = "Press Esc again to cancel the turn."
	cancellingMsg = "Cancelling."
	askToStop     = "Press Ctrl-X again to stop the session."
	takenBack     = "Your queued prompt is back in the box."
	alreadyQueued = "A prompt is already queued. Esc takes it back."
	noRefusal     = "This request has no option that refuses. Choose one by its number."
	nothingToRead = "There's no tool call to read yet."

	connecting      = "Connecting to the Chorale service."
	noSession       = "No sessions yet."
	noneRunning     = "No session is running."
	notRunning      = "The Chorale service isn't running."
	couldntStart    = "The Chorale service couldn't be started: "
	startingService = "Starting the Chorale service."
	noAnswer        = "The Chorale service didn't answer within 5 seconds. Trying again."
)

const (
	textInset         = 3
	boxChrome         = 12
	maxBoxRows        = 12
	requestPromptRows = 2
)

// New returns the model Chorale starts with.
func New(config Config) Model {
	if config.Theme.Name == "" {
		config.Theme = theme.Terminal()
	}
	return Model{config: config, number: 1, listMessage: connecting, prompt: editor.New(MinWidth-textInset, ansi.WcWidth), method: ansi.WcWidth}
}

// Init implements tea.Model.
func (m Model) Init() tea.Cmd {
	return client.Connect(m.number, m.config.Socket, client.ConnectLimit)
}

// Update implements tea.Model.
func (m Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	next, cmd := m.handle(msg)
	model := next.(Model)
	model.top = model.scrolledTop()
	return model, cmd
}

func (m Model) handle(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width, m.height = msg.Width, msg.Height
		m.pendingQuit = false
		m.layOutPrompt()
	case tea.ModeReportMsg:
		if msg.Mode == ansi.ModeUnicodeCore && supportsGraphemes(msg.Value) {
			m.method = ansi.GraphemeWidth
			m.layOutPrompt()
		}
	case tea.PasteMsg:
		m.pendingQuit = false
		m.status = ""
		if !m.tooSmall() {
			m.prompt.Paste(msg.Content)
		}
	case tea.KeyPressMsg:
		return m.press(msg)
	case client.ConnectedMsg:
		return m.connected(msg)
	case startedMsg:
		return m.started(msg)
	case client.ReplyMsg:
		return m.replied(msg)
	case client.EventsMsg:
		return m.applyEvents(msg)
	case client.LostMsg:
		return m.lost(msg)
	case client.RetryMsg:
		if msg.Number != m.number {
			return m, nil
		}
		m.number++
		return m, client.Connect(m.number, m.config.Socket, client.ConnectLimit)
	}
	return m, nil
}

// lost closes a connection that ended and connects again.
func (m Model) lost(msg client.LostMsg) (tea.Model, tea.Cmd) {
	if msg.Number != m.number || m.client == nil {
		return m, nil
	}
	_ = m.client.Close() // the connection is already gone
	m.client = nil
	m.status = lostStatus
	if m.inFlight && m.transcript.Pending() != nil {
		m.transcript.MarkNotKnown()
		m.unknown = true
	}
	m.inFlight = false
	m.number++
	return m, client.Connect(m.number, m.config.Socket, client.ConnectLimit)
}

func (m Model) connected(msg client.ConnectedMsg) (tea.Model, tea.Cmd) {
	if msg.Number != m.number {
		if msg.Client != nil {
			_ = msg.Client.Close() // an old connection, whose answer is no longer wanted
		}
		return m, nil
	}
	if msg.Err != nil {
		return m.failedToConnect(msg)
	}
	m.unreachable, m.startUntil = false, time.Time{}
	m.client = msg.Client
	if m.transcript != nil && m.session != "" {
		return m.resubscribe()
	}
	for _, info := range msg.Sessions {
		if info.State != service.StateStopped && info.State != service.StateFailed {
			return m.open(info)
		}
	}
	m.listMessage = noSession
	if len(msg.Sessions) > 0 {
		m.listMessage = noneRunning
	}
	if m.sendWhenUp {
		m.sendWhenUp = false
		return m.startSession()
	}
	return m, nil
}

// resubscribe asks for the open session's events after the last one applied, on a new connection.
func (m Model) resubscribe() (tea.Model, tea.Cmd) {
	m.subscribed, m.held, m.reconnected = false, nil, true
	return m, tea.Batch(
		client.Subscribe(m.number, m.client, m.session, m.lastSeq),
		client.Events(m.number, m.client),
	)
}

func (m Model) failedToConnect(msg client.ConnectedMsg) (tea.Model, tea.Cmd) {
	if msg.Failure == client.NotListening && m.config.Starter != nil {
		switch {
		case m.startUntil.IsZero():
			if !m.unreachable {
				m.listMessage = startingService
			}
			m.startUntil = time.Now().Add(startLimit)
			return m, m.start()
		case time.Now().After(m.startUntil):
			return m.couldntStart("it didn't answer within 5 seconds.")
		}
		return m, client.RetryAfter(m.number, startPoll)
	}
	m.listMessage = notRunning
	if !m.unreachable {
		m.unreachable = true
		if msg.Failure == client.NotAnswering && m.transcript == nil {
			m.status = noAnswer
			m.downStatus = noAnswer
		}
	}
	return m, client.RetryAfter(m.number, client.RetryInterval)
}

func (m Model) start() tea.Cmd {
	number, starter := m.number, m.config.Starter
	return func() tea.Msg { return startedMsg{number: number, err: starter.Start()} }
}

func (m Model) started(msg startedMsg) (tea.Model, tea.Cmd) {
	if msg.number != m.number {
		return m, nil
	}
	if msg.err != nil {
		return m.couldntStart(msg.err.Error())
	}
	m.number++
	return m, client.Connect(m.number, m.config.Socket, client.ConnectLimit)
}

func (m Model) couldntStart(reason string) (tea.Model, tea.Cmd) {
	m.startUntil = time.Time{}
	m.listMessage = notRunning
	if !m.unreachable {
		m.unreachable = true
		if m.transcript == nil {
			m.status = couldntStart + reason + " Trying again."
			m.downStatus = m.status
		}
	}
	return m, client.RetryAfter(m.number, client.RetryInterval)
}

func (m Model) open(info service.SessionInfo) (tea.Model, tea.Cmd) {
	m.session = info.Session
	m.subscribed, m.held, m.lastSeq, m.reconnected = false, nil, 0, false
	m.folder = info.Folder
	m.transcript = transcript.New()
	if info.Folder != m.config.Folder {
		m.status = "This session runs in another folder: " + info.Folder + ". Prompts go there."
	}
	return m, tea.Batch(
		client.Subscribe(m.number, m.client, info.Session, 0),
		client.Events(m.number, m.client),
	)
}

func (m Model) applyEvents(msg client.EventsMsg) (tea.Model, tea.Cmd) {
	if msg.Number != m.number || m.transcript == nil {
		return m, nil
	}
	if !m.subscribed {
		m.held = append(m.held, msg.Events...)
		return m, client.Events(m.number, m.client)
	}
	model, cmd := m.processEvents(msg.Events)
	return model, tea.Batch(cmd, m.bells(msg.Events), client.Events(m.number, m.client))
}

// bells rings once for each live event that rings it. The events up to where the subscription's
// replay ended are not live, except that those caught up after reconnecting ring once in all.
func (m Model) bells(events []service.Event) tea.Cmd {
	var cmds []tea.Cmd
	caughtUp := false
	for _, e := range events {
		if e.Session != m.session || !rings(e) {
			continue
		}
		if e.Seq > m.replayEnd {
			cmds = append(cmds, tea.Raw("\a"))
		} else if m.reconnected {
			caughtUp = true
		}
	}
	if caughtUp {
		cmds = append(cmds, tea.Raw("\a"))
	}
	return tea.Batch(cmds...)
}

// rings says the event is one that rings the bell.
func rings(e service.Event) bool {
	switch e.Kind {
	case service.KindPermissionRequest, service.KindTurnEnd:
		return true
	case service.KindState:
		return e.State == service.StateFailed || e.State == service.StateStopped
	}
	return false
}

func (m Model) processEvents(events []service.Event) (tea.Model, tea.Cmd) {
	for _, e := range events {
		if e.Session == m.session {
			m.transcript.Apply(e)
			m.lastSeq = max(m.lastSeq, e.Seq)
		}
	}
	m.focusRequest()
	m.keepReaderReadable()
	if !m.turnRunning() {
		m.cancelling = false
	}
	if m.sendFirst && (m.transcript.State() == service.StateFailed || m.transcript.State() == service.StateStopped) {
		m.sendFirst, m.unsent = false, false
		if text, ok := m.transcript.TakeBack(); ok {
			m.prompt.Insert(text)
			m.status = promptNotSent
		}
		return m, nil
	}
	if m.sendFirst && m.unsent && m.transcript.State() == service.StateReady {
		cmd := m.dispatch(m.firstPrompt)
		return m, cmd
	}
	if m.sendQueued && m.unsent && m.transcript.State() == service.StateReady {
		cmd := m.dispatch(m.queuedText)
		return m, cmd
	}
	return m, nil
}

func supportsGraphemes(setting ansi.ModeSetting) bool {
	return setting == ansi.ModeSet || setting == ansi.ModeReset || setting == ansi.ModePermanentlySet
}

func (m Model) layOutPrompt() {
	if !m.tooSmall() {
		m.prompt.SetWidth(m.width-textInset, m.method)
	}
}

func (m Model) press(msg tea.KeyPressMsg) (tea.Model, tea.Cmd) {
	action, bound := editor.Lookup(msg.String())
	m.status = ""
	if bound && action.Kind == editor.ActionInterrupt {
		if !m.tooSmall() {
			m.prompt.EndGroup()
		}
		return m.interrupt()
	}
	m.pendingQuit = false
	escAgain := m.escOnce
	m.escOnce = false
	stopAgain := m.stopOnce
	m.stopOnce = false
	if m.boxFocus && m.oldestRequest() != nil && !m.reading {
		if cmd, handled := m.boxKey(msg); handled {
			return m, cmd
		}
		m.boxFocus = false
	}
	switch {
	case m.tooSmall():
	case m.reading:
		m.read(msg)
	case msg.String() == "esc" && m.unsent:
		m.takeBack()
	case msg.String() == "esc" && m.session != "" && m.turnRunning():
		if escAgain {
			m.cancelling = true
			return m, client.Cancel(m.number, m.client, m.session)
		}
		m.escOnce = true
		m.status = askToCancel
	case (msg.String() == "pgup" || msg.String() == "shift+pgup") && m.transcript != nil:
		m.pageUp()
	case (msg.String() == "pgdown" || msg.String() == "shift+pgdown") && m.transcript != nil:
		m.pageDown()
	case msg.String() == "ctrl+o" && m.transcript != nil && len(m.toolCalls()) == 0 && m.oldestRequest() == nil:
		m.status = nothingToRead
	case msg.String() == "ctrl+o" && m.transcript != nil:
		m.openReader()
	case msg.String() == "tab" && m.transcript != nil && m.oldestRequest() != nil:
		m.boxFocus = true
	case bound && action.Kind == editor.ActionCopy:
		return m.copySelection()
	case msg.String() == "ctrl+x" && m.session != "" && m.transcript != nil && !m.prompt.HasSelection() && m.sessionOpen():
		if stopAgain {
			return m, client.Stop(m.number, m.client, m.session)
		}
		m.stopOnce = true
		m.status = askToStop
	case bound && action.Kind == editor.ActionCut:
		return m.cutSelection()
	case bound:
		m.prompt.Apply(action)
		if action.Kind == editor.ActionSend && strings.Trim(m.prompt.Text(), " \n") != "" {
			return m.sendPrompt()
		}
	case msg.Text != "":
		m.prompt.Insert(msg.Text)
	default:
		m.prompt.EndGroup()
	}
	return m, nil
}

func (m Model) sendPrompt() (tea.Model, tea.Cmd) {
	switch {
	case m.client == nil:
		m.status = m.downStatus
		m.sendWhenUp = m.downStatus == ""
	case m.transcript == nil:
		return m.startSession()
	case m.session != "" && !m.sessionOpen():
		return m.startSession()
	case m.session != "" && m.transcript.State() == service.StateReady && m.transcript.QueuePrompt(m.prompt.Text()):
		text := m.prompt.Text()
		m.prompt.Clear()
		cmd := m.dispatch(text)
		return m, cmd
	case m.session != "" && m.busy() && m.transcript.QueuePrompt(m.prompt.Text()):
		m.queuedText = m.prompt.Text()
		m.prompt.Clear()
		m.sendQueued = true
		m.unsent = true
	case m.session != "" && m.busy():
		m.status = alreadyQueued
	}
	return m, nil
}

func (m Model) sessionOpen() bool {
	state := m.transcript.State()
	return state != service.StateStopped && state != service.StateFailed
}

func (m Model) turnRunning() bool {
	state := m.transcript.State()
	return state == service.StateWorking || state == service.StateWaitingForApproval
}

func (m Model) busy() bool {
	switch m.transcript.State() {
	case service.StateStarting, service.StateWorking, service.StateWaitingForApproval:
		return true
	}
	return false
}

func (m Model) startSession() (tea.Model, tea.Cmd) {
	m.firstPrompt = m.prompt.Text()
	m.prompt.Clear()
	m.folder = m.config.Folder
	m.session, m.subscribed, m.held, m.lastSeq, m.reconnected = "", false, nil, 0, false
	m.transcript = transcript.New()
	m.transcript.QueuePrompt(m.firstPrompt)
	m.unsent = true
	return m, client.Start(m.number, m.client, m.folder)
}

func (m Model) refused(err error) Model {
	m.unsent = false
	m.prompt.Insert(m.firstPrompt)
	m.transcript = nil
	m.status = err.Error()
	var refusal *api.Error
	if errors.As(err, &refusal) {
		m.status = refusal.Message
	}
	return m
}

func (m Model) replied(msg client.ReplyMsg) (tea.Model, tea.Cmd) {
	var refused *api.Error
	if msg.Number == m.number && msg.Method == "session.subscribe" && errors.As(msg.Err, &refused) {
		return m.backToTheList(refused.Message), nil
	}
	if msg.Number == m.number && msg.Method == "session.subscribe" && msg.Err == nil && !m.subscribed {
		m.subscribed, m.replayEnd = true, msg.LastSeq
		held := m.held
		m.held = nil
		model, cmd := m.processEvents(held)
		settled := model.(Model).settle()
		return settled, tea.Batch(cmd, m.bells(held))
	}
	if msg.Number == m.number && msg.Method == "approvals.answer" && msg.Err != nil {
		m.status = msg.Err.Error()
		var refusal *api.Error
		if errors.As(msg.Err, &refusal) {
			m.status = refusal.Message
		}
		return m, nil
	}
	if msg.Number == m.number && msg.Method == "session.prompt" && msg.Err == nil {
		m.inFlight = false
		return m, nil
	}
	if msg.Number == m.number && msg.Method == "session.prompt" && errors.As(msg.Err, &refused) {
		m.inFlight = false
		if text, ok := m.transcript.TakeBack(); ok {
			m.prompt.Insert(text)
		}
		m.status = refused.Message
		return m, nil
	}
	if msg.Number != m.number || msg.Method != "session.start" {
		return m, nil
	}
	if msg.Err != nil {
		return m.refused(msg.Err), nil
	}
	m.session = msg.Session
	m.subscribed, m.held, m.lastSeq, m.reconnected = false, nil, 0, false
	m.sendFirst = m.unsent
	return m, tea.Batch(client.Subscribe(m.number, m.client, m.session, 0), client.Events(m.number, m.client))
}

func (m Model) interrupt() (tea.Model, tea.Cmd) {
	switch {
	case m.pendingQuit:
		return m, m.quit()
	case !m.tooSmall() && m.unsent && m.prompt.Text() == "":
		m.takeBack()
	case m.tooSmall() || m.prompt.Text() == "":
		m.pendingQuit = true
	case m.prompt.HasSelection():
		return m.copySelection()
	default:
		m.prompt.Clear()
		m.status = promptCleared
	}
	return m, nil
}

func (m Model) quit() tea.Cmd {
	if m.client == nil {
		return tea.Quit
	}
	c := m.client
	return tea.Sequence(func() tea.Msg {
		_ = c.Close() // the program is ending, so a failed close changes nothing
		return nil
	}, tea.Quit)
}

func (m Model) copySelection() (tea.Model, tea.Cmd) {
	if !m.prompt.HasSelection() {
		return m, nil
	}
	m.prompt.EndGroup()
	m.status = copied
	return m, tea.SetClipboard(m.prompt.SelectedText())
}

func (m Model) cutSelection() (tea.Model, tea.Cmd) {
	if !m.prompt.HasSelection() {
		return m, nil
	}
	m.prompt.EndGroup()
	text := m.prompt.SelectedText()
	m.prompt.Delete()
	m.status = cut
	return m, tea.SetClipboard(text)
}

func (m Model) tooSmall() bool {
	return m.width < MinWidth || m.height < MinHeight
}

// TranscriptSize returns how many entries the open transcript holds and how many times their
// rows have been built and laid out, for tests.
func (m Model) TranscriptSize() (entries, wraps, layouts int) {
	if m.transcript == nil {
		return 0, 0, 0
	}
	return len(m.transcript.Entries()), m.transcript.Wraps(), m.transcript.Layouts()
}

// View implements tea.Model.
func (m Model) View() tea.View {
	view := tea.NewView("")
	view.AltScreen = true
	if m.width == 0 || m.height == 0 {
		return view
	}

	var screen screens.Screen
	switch {
	case m.tooSmall():
		screen = toosmall.Render(m.config.Theme, m.width, m.height, MinWidth, MinHeight, m.tooSmallMessage())
	case m.reading && m.readable():
		screen = m.readerScreen()
	case m.transcript != nil:
		screen = session.Render(m.config.Theme, m.width, m.height, m.sessionView())
	default:
		screen = sessionlist.Render(m.config.Theme, m.width, m.height, m.listMessage, m.promptBox())
	}
	if m.config.Theme.Name == theme.ContrastName {
		screen.Content = theme.Paint(screen.Content, m.width, m.height)
	}
	view.SetContent(screen.Content)
	cursor := tea.NewCursor(screen.CursorX, screen.CursorY)
	cursor.Blink = false // nothing animates
	view.Cursor = cursor
	return view
}

func (m Model) sessionView() session.View {
	return session.View{
		Name:       filepath.Base(m.folder),
		Path:       m.folder,
		Elsewhere:  m.folder != m.config.Folder,
		State:      m.stateWords(),
		Transcript: m.transcript,
		Method:     m.method,
		Prompt:     m.promptBox(),
		Scrolled:   m.scrolled,
		ScrollTop:  m.scrollTop,
		Request:    m.oldestRequest(),
		Requests:   len(m.transcript.Requests()),
		BoxFocus:   m.boxFocus,
		Option:     m.option,
		KeyLine:    m.keyLine(),
	}
}

func (m Model) keyLine() string {
	if m.oldestRequest() != nil {
		if m.boxFocus {
			return fmt.Sprintf("1–%d choose · Esc deny · Tab prompt", min(9, len(m.oldestRequest().Options)))
		}
		return "Tab to answer · PgUp scroll"
	}
	if m.unsent {
		return "Esc take back · PgUp scroll"
	}
	if m.transcript.State() == service.StateWorking {
		return "Esc cancel · PgUp scroll"
	}
	return "PgUp scroll · Ctrl-O read · Ctrl-X stop"
}

func (m Model) stateWords() string {
	if m.client == nil {
		return "✗ not connected"
	}
	return stateWords(m.transcript.State())
}

func stateWords(state service.State) string {
	switch state {
	case "", service.StateStarting:
		return "… starting"
	case service.StateReady:
		return "✓ ready"
	case service.StateWorking:
		return "♪ working"
	case service.StateWaitingForApproval:
		return "⚑ needs you"
	case service.StateStopped:
		return "■ stopped"
	case service.StateFailed:
		return "✗ failed"
	}
	return ""
}

func (m Model) tooSmallMessage() toosmall.Message {
	message := toosmall.Message{PromptKept: m.prompt.Text() != ""}
	if m.pendingQuit {
		message.AskToQuit = askToQuit
	}
	return message
}

func (m Model) boxRows(total int) int {
	extraStatus := len(promptbox.StatusRows(m.shownStatus(), m.width)) - 1
	rows := min(total, maxBoxRows, m.height-boxChrome-extraStatus)
	if m.transcript != nil && m.oldestRequest() != nil && !m.tooSmall() {
		asking := session.RequestHeight(m.config.Theme, m.width, m.height, extraStatus+1, session.View{
			Request: m.oldestRequest(), Requests: len(m.transcript.Requests()), Method: m.method,
		})
		rows = min(rows, requestPromptRows, m.height-boxChrome-extraStatus-asking)
	}
	return max(1, rows)
}

func (m Model) scrolledTop() int {
	if m.tooSmall() {
		return m.top
	}
	total := len(m.prompt.Rows())
	shown := m.boxRows(total)
	caretRow, _ := m.prompt.CursorPos()
	top := m.top
	if caretRow < top {
		top = caretRow
	}
	if caretRow >= top+shown {
		top = caretRow - shown + 1
	}
	return max(0, min(top, total-shown))
}

func (m Model) promptBox() promptbox.Prompt {
	caretRow, col := m.prompt.CursorPos()
	all := m.prompt.Rows()
	shown := m.boxRows(len(all))
	prompt := promptbox.Prompt{
		Unfocused: m.boxFocus,
		CursorRow: caretRow - m.top,
		CursorCol: col,
		Above:     m.top,
		Below:     len(all) - m.top - shown,
	}
	start, end := m.prompt.Selection()
	chars := m.prompt.Chars()
	for _, r := range all[m.top : m.top+shown] {
		from, to := min(max(start, r.Start), r.End), min(max(end, r.Start), r.End)
		prompt.Rows = append(prompt.Rows, promptbox.Row{
			Before:   strings.Join(chars[r.Start:from], ""),
			Selected: strings.Join(chars[from:to], ""),
			After:    strings.Join(chars[to:r.End], ""),
		})
	}
	switch {
	case m.prompt.HasSelection():
		prompt.CtrlC = "copy"
	case m.prompt.Text() != "":
		prompt.CtrlC = "clear"
	case m.unsent && m.transcript != nil:
		prompt.CtrlC = "take back"
	default:
		prompt.CtrlC = "quit"
	}
	prompt.Status = m.shownStatus()
	return prompt
}

func (m Model) shownStatus() string {
	status := m.status
	if m.pendingQuit {
		status = askToQuit
	}
	if status == "" && m.transcript != nil && m.client == nil {
		status = lostStatus
	}
	if status == "" && m.cancelling {
		status = cancellingMsg
	}
	if status == "" {
		status = selectedCount(m.prompt.SelectedCount())
	}
	if m.transcript != nil && m.oldestRequest() != nil && !m.tooSmall() {
		status = promptbox.LimitStatus(status, m.width, 3)
	}
	return status
}

func selectedCount(n int) string {
	switch n {
	case 0:
		return ""
	case 1:
		return "1 character selected"
	}
	return strconv.Itoa(n) + " characters selected"
}

func (m Model) toolCalls() []*transcript.Entry {
	var calls []*transcript.Entry
	for _, e := range m.transcript.Entries() {
		if e.Kind == transcript.ToolCallEntry {
			calls = append(calls, e)
		}
	}
	return calls
}

func (m Model) readerScreen() screens.Screen {
	calls := m.toolCalls()
	if request := m.oldestRequest(); request != nil && m.readRequest {
		number := len(calls) + 1
		for i, call := range calls {
			if call.Tool.ID == request.ToolCall {
				number = i + 1
			}
		}
		return session.RenderReader(m.config.Theme, m.width, m.height, session.ReaderView{
			Number:  number,
			Total:   max(len(calls), number),
			Request: request,
			Method:  m.method,
			Scroll:  m.readScroll,
		})
	}
	index := min(max(m.readIndex, 0), len(calls)-1)
	return session.RenderReader(m.config.Theme, m.width, m.height, session.ReaderView{
		Number: index + 1,
		Total:  len(calls),
		Tool:   calls[index].Tool,
		Method: m.method,
		Scroll: m.readScroll,
	})
}

func (m *Model) read(msg tea.KeyPressMsg) {
	switch msg.String() {
	case "esc", "ctrl+o":
		m.reading = false
		if m.focusOnClose && m.oldestRequest() != nil && m.prompt.Text() == "" {
			m.boxFocus = true
		}
		m.focusOnClose = false
	case "up":
		m.readScroll = max(m.readScroll-1, 0)
	case "down":
		m.readScroll++
	case "pgup":
		m.readScroll = max(m.readScroll-session.ReaderPage(m.height), 0)
	case "pgdown":
		m.readScroll += session.ReaderPage(m.height)
	case "left":
		m.readIndex = max(m.readIndex-1, 0)
		m.readScroll = 0
	case "right":
		m.readIndex = min(m.readIndex+1, len(m.toolCalls())-1)
		m.readScroll = 0
	}
}

// pageUp scrolls the transcript back by its height less one row.
func (m *Model) pageUp() {
	room, total := session.Measure(m.config.Theme, m.width, m.height, m.sessionView())
	top := m.scrollTop
	if !m.scrolled {
		top = max(total-room, 0)
	}
	m.scrolled = true
	m.scrollTop = max(top-(room-1), 0)
}

// pageDown scrolls the transcript forward by its height less one row, and follows its end again on reaching it.
func (m *Model) pageDown() {
	if !m.scrolled {
		return
	}
	room, total := session.Measure(m.config.Theme, m.width, m.height, m.sessionView())
	m.scrollTop += room - 1
	if m.scrollTop >= total-room {
		m.scrolled = false
	}
}

func (m Model) oldestRequest() *transcript.Request {
	if requests := m.transcript.Requests(); len(requests) > 0 {
		return &requests[0]
	}
	return nil
}

// focusRequest gives the box focus when a request arrives and the prompt has focus, is empty and
// the reader is closed. After an answer the next request keeps the focus the box had.
func (m *Model) focusRequest() {
	request := m.oldestRequest()
	switch {
	case request == nil:
		m.asked, m.boxFocus = "", false
	case request.ID != m.asked:
		m.asked, m.option = request.ID, 0
		m.boxFocus = m.boxFocus || (m.prompt.Text() == "" && !m.reading)
		m.focusOnClose = m.reading && !m.boxFocus
	}
}

// boxKey handles a key while the permission box has focus. It reports whether the box used the key.
func (m *Model) boxKey(msg tea.KeyPressMsg) (tea.Cmd, bool) {
	request := m.oldestRequest()
	key := msg.String()
	if m.pressed != "" && (key != m.pressed || m.pressedFor != request.ID) {
		m.pressed = ""
		return nil, true
	}
	if n, err := strconv.Atoi(key); err == nil && n >= 1 && n <= min(9, len(request.Options)) {
		first, end := session.OptionsOnScreen(m.config.Theme, m.width, m.height, len(promptbox.StatusRows(m.shownStatus(), m.width)), m.sessionView())
		if n-1 < first || n-1 >= end {
			m.option = n - 1
			return nil, true
		}
		return m.choose(request, n-1, key), true
	}
	switch msg.String() {
	case "ctrl+o":
		m.openReader()
		return nil, true
	case "tab":
		m.boxFocus = false
		return nil, true
	case "up":
		m.option = max(m.option-1, 0)
		return nil, true
	case "down":
		m.option = min(m.option+1, len(request.Options)-1)
		return nil, true
	case "enter":
		return m.choose(request, m.option, key), true
	case "esc":
		for _, option := range request.Options {
			if option.Kind == "reject_once" || option.Kind == "reject_always" {
				return client.Answer(m.number, m.client, request.ID, option.ID), true
			}
		}
		m.status = noRefusal
		return nil, true
	}
	return nil, false
}

// choose answers with the option, or, for one that takes a second press of the same key, says
// what it does and waits for that press.
func (m *Model) choose(request *transcript.Request, option int, key string) tea.Cmd {
	if words, needs := secondPress(request.Options[option]); needs && m.pressed != key {
		m.pressed, m.pressedFor = key, request.ID
		m.status = "Press " + strings.ToUpper(key[:1]) + key[1:] + " again to " + words
		return nil
	}
	m.pressed = ""
	return client.Answer(m.number, m.client, request.ID, request.Options[option].ID)
}

// backToTheList drops the open session, which the service no longer has, and shows the session
// list with the service's message.
func (m Model) backToTheList(message string) Model {
	m.transcript, m.session, m.held, m.subscribed = nil, "", nil, false
	m.unsent, m.sendFirst, m.sendQueued, m.inFlight, m.unknown = false, false, false, false, false
	m.reading, m.boxFocus = false, false
	m.listMessage = noSession
	m.status = message
	return m
}

// settle returns a prompt whose outcome was unknown to the box once the catch-up has not shown it.
func (m Model) settle() Model {
	if !m.unknown {
		return m
	}
	m.unknown = false
	if text, ok := m.transcript.TakeBack(); ok {
		m.prompt.Insert(text)
		m.status = promptNotSent
	}
	return m
}

// dispatch sends a prompt that was queued, and notes that its answer is awaited.
func (m *Model) dispatch(text string) tea.Cmd {
	m.unsent, m.sendFirst, m.sendQueued, m.inFlight = false, false, false, true
	return client.Prompt(m.number, m.client, m.session, text)
}

// takeBack puts the queued prompt back in the box, after any text there, and keeps it from being sent.
func (m *Model) takeBack() {
	m.unsent, m.sendFirst, m.sendQueued = false, false, false
	text, ok := m.transcript.TakeBack()
	if !ok {
		return
	}
	if m.prompt.Text() != "" {
		text = "\n" + text
	}
	m.prompt.EndGroup()
	m.prompt.Move(editor.MoveEnd, false)
	m.prompt.Paste(text)
	m.status = takenBack
}

// openReader opens the reader on the waiting request, or else the newest tool call.
func (m *Model) openReader() {
	m.reading = true
	m.readRequest = m.oldestRequest() != nil
	m.readIndex = len(m.toolCalls()) - 1
	m.readScroll = 0
}

// readable says the reader has a request or a tool call to show.
func (m Model) readable() bool {
	return (m.readRequest && m.oldestRequest() != nil) || len(m.toolCalls()) > 0
}

// keepReaderReadable moves the reader off a request that has gone to the newest tool call, and
// closes it when there is nothing left to read.
func (m *Model) keepReaderReadable() {
	if !m.reading || !m.readRequest || m.oldestRequest() != nil {
		return
	}
	m.readRequest = false
	m.readIndex = len(m.toolCalls()) - 1
	m.readScroll = 0
	if m.readIndex < 0 {
		m.reading = false
	}
}
