// Package client turns the service's API into commands and messages for the Bubble Tea program.
package client

import (
	"context"
	"errors"
	"syscall"
	"time"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/service"
)

// The time limit on connecting, and the pause before trying again.
const (
	ConnectLimit  = 5 * time.Second
	RetryInterval = 2 * time.Second
)

// Failure says why connecting failed.
type Failure int

// The ways connecting can fail.
const (
	// NotListening means nothing is listening at the socket: the file is missing or refuses connections.
	NotListening Failure = iota + 1
	// NotAnswering means something accepted the connection and didn't answer in time.
	NotAnswering
	// Failed means any other failure.
	Failed
)

// ConnectedMsg is the result of Connect. Number is the number of the connection that was tried.
// Client and Sessions are set when Err is nil, and Failure when it isn't.
type ConnectedMsg struct {
	Number   int
	Client   *api.Client
	Sessions []service.SessionInfo
	Failure  Failure
	Err      error
}

// ReplyMsg is the answer to a call. Number is the connection the call was made on, Method the
// method called, and Key what the caller gave to tell its replies apart.
type ReplyMsg struct {
	Number   int
	Method   string
	Key      string
	Err      error
	Session  string
	LastSeq  int64
	Sessions []service.SessionInfo
}

// EventsMsg holds every event that had arrived, in order, when the reader woke.
type EventsMsg struct {
	Number int
	Events []service.Event
}

// LostMsg says the connection ended. It is the last message of that connection's reader.
type LostMsg struct {
	Number int
	Err    error
}

// RetryMsg says it is time to try connecting again after the attempt numbered Number.
type RetryMsg struct {
	Number int
}

// Connect dials the service's socket, checks its status and lists its sessions, within limit.
func Connect(number int, socket string, limit time.Duration) tea.Cmd {
	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), limit)
		defer cancel()
		c, err := api.Dial(ctx, socket)
		if err != nil {
			return ConnectedMsg{Number: number, Failure: classify(err), Err: err}
		}
		if err := c.Call(ctx, "service.status", nil, nil); err != nil {
			_ = c.Close() // the failed call's error is the one to report
			return ConnectedMsg{Number: number, Failure: classify(err), Err: err}
		}
		var list struct {
			Sessions []service.SessionInfo `json:"sessions"`
		}
		if err := c.Call(ctx, "session.list", nil, &list); err != nil {
			_ = c.Close() // the failed call's error is the one to report
			return ConnectedMsg{Number: number, Failure: classify(err), Err: err}
		}
		return ConnectedMsg{Number: number, Client: c, Sessions: list.Sessions}
	}
}

func classify(err error) Failure {
	switch {
	case errors.Is(err, syscall.ENOENT), errors.Is(err, syscall.ECONNREFUSED):
		return NotListening
	case errors.Is(err, context.DeadlineExceeded):
		return NotAnswering
	}
	return Failed
}

// RetryAfter returns a command that sends a RetryMsg once d has passed.
func RetryAfter(number int, d time.Duration) tea.Cmd {
	return tea.Tick(d, func(time.Time) tea.Msg { return RetryMsg{Number: number} })
}

// Start calls session.start for folder. The reply's Session is the new session.
func Start(number int, c *api.Client, folder string) tea.Cmd {
	return call(number, c, "session.start", folder, map[string]string{"folder": folder}, func(r *ReplyMsg) any {
		return &struct {
			Session *string `json:"session"`
		}{&r.Session}
	})
}

// List calls session.list. The reply's Sessions are the sessions.
func List(number int, c *api.Client) tea.Cmd {
	return call(number, c, "session.list", "", nil, func(r *ReplyMsg) any {
		return &struct {
			Sessions *[]service.SessionInfo `json:"sessions"`
		}{&r.Sessions}
	})
}

// Subscribe calls session.subscribe for the events after the given number. The reply's LastSeq is where the replay ends.
func Subscribe(number int, c *api.Client, session string, after int64) tea.Cmd {
	return call(number, c, "session.subscribe", session, map[string]any{"session": session, "after": after}, func(r *ReplyMsg) any {
		return &struct {
			LastSeq *int64 `json:"lastSeq"`
		}{&r.LastSeq}
	})
}

// Prompt calls session.prompt. The reply's Key is the text.
func Prompt(number int, c *api.Client, session, text string) tea.Cmd {
	return call(number, c, "session.prompt", text, map[string]string{"session": session, "text": text}, nil)
}

// Cancel calls session.cancel.
func Cancel(number int, c *api.Client, session string) tea.Cmd {
	return call(number, c, "session.cancel", session, map[string]string{"session": session}, nil)
}

// Stop calls session.stop.
func Stop(number int, c *api.Client, session string) tea.Cmd {
	return call(number, c, "session.stop", session, map[string]string{"session": session}, nil)
}

// Answer calls approvals.answer. The reply's Key is the request.
func Answer(number int, c *api.Client, request, option string) tea.Cmd {
	return call(number, c, "approvals.answer", request, map[string]string{"request": request, "option": option}, nil)
}

func call(number int, c *api.Client, method, key string, params any, into func(*ReplyMsg) any) tea.Cmd {
	return func() tea.Msg {
		reply := ReplyMsg{Number: number, Method: method, Key: key}
		var result any
		if into != nil {
			result = into(&reply)
		}
		reply.Err = c.Call(context.Background(), method, params, result)
		return reply
	}
}

// Events waits for the connection's next event, and returns it with every other event that
// had already arrived. When the connection ends it returns a LostMsg. The caller starts the next
// wait after each EventsMsg, so a connection has one reader.
func Events(number int, c *api.Client) tea.Cmd {
	return func() tea.Msg {
		first, err := c.Next(context.Background())
		if err != nil {
			return LostMsg{Number: number, Err: err}
		}
		events := []service.Event{first}
		buffered, stop := context.WithCancel(context.Background())
		stop() // a cancelled context makes Next return only what has already arrived
		for {
			e, err := c.Next(buffered)
			if err != nil {
				break
			}
			events = append(events, e)
		}
		return EventsMsg{Number: number, Events: events}
	}
}
