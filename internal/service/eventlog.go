package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"
)

// MaxQueuedEvents is how many live events an outbox holds unsent before it closes.
const MaxQueuedEvents = 10000

// ErrOutboxClosed is the error Next returns once an outbox is closed.
var ErrOutboxClosed = errors.New("the client's outgoing queue is closed")

type recorder interface {
	Record(e Event, line []byte) error
}

type loggedEvent struct {
	event Event
	frame []byte
}

// EventLog numbers a session's events, records them, and sends them to subscribers.
type EventLog struct {
	session string
	record  recorder
	now     func() time.Time

	mu      sync.Mutex
	events  []loggedEvent
	subs    map[*Outbox]bool
	watched map[*Outbox]bool
}

// NewEventLog returns an empty log for session that records each event with rec, if rec isn't nil.
func NewEventLog(session string, rec recorder, now func() time.Time) *EventLog {
	return &EventLog{session: session, record: rec, now: now, subs: make(map[*Outbox]bool), watched: make(map[*Outbox]bool)}
}

// Append numbers e, records it, and sends it to every subscriber. An event that can't be
// recorded is neither kept nor sent, and its number is used by the next.
func (l *EventLog) Append(e Event) (Event, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	e.Seq = int64(len(l.events)) + 1
	e.Session = l.session
	e.Time = l.now()
	line, err := json.Marshal(e)
	if err != nil {
		return Event{}, err
	}
	if l.record != nil {
		if err := l.record.Record(e, line); err != nil {
			return Event{}, err
		}
	}
	l.keep(e, notification(line))
	return e, nil
}

// LoadEventLog returns a log holding events, numbered from one, that records nothing more.
func LoadEventLog(session string, events []Event, now func() time.Time) (*EventLog, error) {
	l := NewEventLog(session, nil, now)
	for i, e := range events {
		if e.Seq != int64(i)+1 {
			return nil, fmt.Errorf("event %d is numbered %d", i+1, e.Seq)
		}
		line, err := json.Marshal(e)
		if err != nil {
			return nil, err
		}
		l.events = append(l.events, loggedEvent{event: e, frame: notification(line)})
	}
	return l, nil
}

// Send numbers e and sends it to every subscriber without recording it, for when recording has failed.
func (l *EventLog) Send(e Event) Event {
	l.mu.Lock()
	defer l.mu.Unlock()
	e.Seq = int64(len(l.events)) + 1
	e.Session = l.session
	e.Time = l.now()
	line, err := json.Marshal(e)
	if err != nil {
		return e
	}
	l.keep(e, notification(line))
	return e
}

func (l *EventLog) keep(e Event, frame []byte) {
	l.events = append(l.events, loggedEvent{event: e, frame: frame})
	for o := range l.subs {
		if !o.PushEvent(frame) {
			delete(l.subs, o)
		}
	}
}

// Subscribe queues response on o, unless it is nil, then every event after the number after, then
// every later event.
// It replaces any earlier subscription of o. Only the later events count towards MaxQueuedEvents.
func (l *EventLog) Subscribe(o *Outbox, after int64, response []byte) {
	l.SubscribeFrom(o, after, func(int64) []byte { return response })
}

// SubscribeFrom is Subscribe with a response built by respond from the number of the log's last
// event, while the log is locked, so that number is exactly where the replay ends.
func (l *EventLog) SubscribeFrom(o *Outbox, after int64, respond func(lastSeq int64) []byte) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if response := respond(int64(len(l.events))); response != nil {
		o.PushResponse(response)
	}
	for _, le := range l.events[min(max(after, 0), int64(len(l.events))):] {
		if !o.push(queued{frame: le.frame}) {
			delete(l.subs, o)
			return
		}
	}
	l.subs[o] = true
	if !l.watched[o] {
		l.watched[o] = true
		go l.dropWhenClosed(o)
	}
}

// Replay queues response on o, unless it is nil, then every event after the number after,
// without subscribing o to later events.
func (l *EventLog) Replay(o *Outbox, after int64, response []byte) {
	l.ReplayFrom(o, after, func(int64) []byte { return response })
}

// ReplayFrom is Replay with a response built by respond from the number of the log's last event.
func (l *EventLog) ReplayFrom(o *Outbox, after int64, respond func(lastSeq int64) []byte) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if response := respond(int64(len(l.events))); response != nil {
		o.PushResponse(response)
	}
	for _, le := range l.events[min(max(after, 0), int64(len(l.events))):] {
		if !o.push(queued{frame: le.frame}) {
			return
		}
	}
}

func (l *EventLog) dropWhenClosed(o *Outbox) {
	<-o.Done()
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.subs, o)
	delete(l.watched, o)
}

// Unsubscribe stops sending events to o, then queues response on it unless it is nil.
func (l *EventLog) Unsubscribe(o *Outbox, response []byte) {
	l.mu.Lock()
	delete(l.subs, o)
	l.mu.Unlock()
	if response != nil {
		o.PushResponse(response)
	}
}

// LastSeq returns the number of the last event, or 0 when there is none.
func (l *EventLog) LastSeq() int64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	return int64(len(l.events))
}

func (l *EventLog) subscribers() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.subs)
}

func notification(event []byte) []byte {
	frame := make([]byte, 0, len(event)+64)
	frame = append(frame, `{"jsonrpc":"2.0","method":"session.event","params":`...)
	frame = append(frame, event...)
	return append(frame, '}')
}

type queued struct {
	frame []byte
	event bool
}

// Outbox is one client's single queue of outgoing frames, in the order they were queued.
type Outbox struct {
	mu     sync.Mutex
	frames []queued
	events int
	closed bool
	wake   chan struct{}
	done   chan struct{}
}

// NewOutbox returns an empty, open outbox.
func NewOutbox() *Outbox {
	return &Outbox{wake: make(chan struct{}, 1), done: make(chan struct{})}
}

// PushResponse queues a response frame.
func (o *Outbox) PushResponse(frame []byte) {
	o.push(queued{frame: frame})
}

// PushEvent queues an event frame, closing the outbox instead if it would hold more than
// MaxQueuedEvents events. It reports whether the outbox is still open.
func (o *Outbox) PushEvent(frame []byte) bool {
	return o.push(queued{frame: frame, event: true})
}

func (o *Outbox) push(q queued) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.closed {
		return false
	}
	if q.event {
		if o.events == MaxQueuedEvents {
			o.closeLocked()
			return false
		}
		o.events++
	}
	o.frames = append(o.frames, q)
	select {
	case o.wake <- struct{}{}:
	default:
	}
	return true
}

// Next waits for the next frame and removes it from the queue.
func (o *Outbox) Next(ctx context.Context) ([]byte, error) {
	for {
		o.mu.Lock()
		if o.closed {
			o.mu.Unlock()
			return nil, ErrOutboxClosed
		}
		if len(o.frames) > 0 {
			q := o.frames[0]
			o.frames[0] = queued{}
			o.frames = o.frames[1:]
			if q.event {
				o.events--
			}
			o.mu.Unlock()
			return q.frame, nil
		}
		o.mu.Unlock()
		select {
		case <-o.wake:
		case <-o.done:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

// Close closes the outbox and drops what it holds.
func (o *Outbox) Close() {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.closeLocked()
}

func (o *Outbox) closeLocked() {
	if o.closed {
		return
	}
	o.closed = true
	o.frames = nil
	close(o.done)
}

// Done returns a channel that is closed once the outbox is closed.
func (o *Outbox) Done() <-chan struct{} {
	return o.done
}
