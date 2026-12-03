package service

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"
)

var fixedTime = time.Date(2026, 12, 2, 9, 30, 0, 0, time.UTC)

func fixedClock() time.Time { return fixedTime }

type frame struct {
	ID     *int            `json:"id"`
	Method string          `json:"method"`
	Result json.RawMessage `json:"result"`
	Params struct {
		Seq     int64  `json:"seq"`
		Session string `json:"session"`
		Kind    string `json:"kind"`
		Text    string `json:"text"`
	} `json:"params"`
}

func response(id int) []byte {
	data, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, "result": map[string]any{}})
	if err != nil {
		panic(err)
	}
	return data
}

func nextFrame(t *testing.T, o *Outbox) frame {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
	defer cancel()
	data, err := o.Next(ctx)
	if err != nil {
		t.Fatalf("Next returned %v, want a frame", err)
	}
	var f frame
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("frame %s is not JSON: %v", data, err)
	}
	return f
}

func reply(text string) Event {
	return Event{Kind: KindReply, Text: text}
}

func TestEventsAreNumberedFromOneWithNoGap(t *testing.T) {
	l := NewEventLog("s-1", nil, fixedClock)

	for i := 1; i <= 100; i++ {
		e, err := l.Append(reply("x"))
		if err != nil {
			t.Fatalf("Append returned %v, want no error", err)
		}
		if e.Seq != int64(i) || e.Session != "s-1" || !e.Time.Equal(fixedTime) {
			t.Fatalf("event %d is %+v, want seq %d for s-1 at %v", i, e, i, fixedTime)
		}
	}
	if got := l.LastSeq(); got != 100 {
		t.Errorf("the last sequence number is %d, want 100", got)
	}
}

func TestAnEventIsSentAsASessionEventNotification(t *testing.T) {
	l := NewEventLog("s-1", nil, fixedClock)
	o := NewOutbox()
	l.Subscribe(o, 0, response(7))
	if _, err := l.Append(reply("Hello")); err != nil {
		t.Fatalf("Append returned %v, want no error", err)
	}

	if f := nextFrame(t, o); f.ID == nil || *f.ID != 7 {
		t.Fatalf("the first frame is %+v, want the subscribe response", f)
	}
	ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
	defer cancel()
	data, err := o.Next(ctx)
	if err != nil {
		t.Fatalf("Next returned %v, want the event", err)
	}
	want := `{"jsonrpc":"2.0","method":"session.event","params":{"kind":"reply","seq":1,"session":"s-1","text":"Hello","time":"2026-12-02T09:30:00Z"}}`
	if string(data) != want {
		t.Errorf("the frame is %s, want %s", data, want)
	}
}

func TestSubscribingWhileEventsAreAppendedMissesNoneAndRepeatsNone(t *testing.T) {
	l := NewEventLog("s-1", nil, fixedClock)
	for range 50 {
		if _, err := l.Append(reply("before")); err != nil {
			t.Fatalf("Append returned %v, want no error", err)
		}
	}
	const more = 2000
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for range more {
			if _, err := l.Append(reply("during")); err != nil {
				t.Errorf("Append returned %v, want no error", err)
				return
			}
		}
	}()

	o := NewOutbox()
	l.Subscribe(o, 20, response(1))
	wg.Wait()

	if f := nextFrame(t, o); f.ID == nil || *f.ID != 1 {
		t.Fatalf("the first frame is %+v, want the subscribe response", f)
	}
	for want := int64(21); want <= 50+more; want++ {
		f := nextFrame(t, o)
		if f.Params.Seq != want {
			t.Fatalf("received event %d, want %d", f.Params.Seq, want)
		}
	}
	assertNothingQueued(t, o)
}

func TestSubscribingAgainStartsFromTheNewNumber(t *testing.T) {
	l := NewEventLog("s-1", nil, fixedClock)
	for range 6 {
		if _, err := l.Append(reply("x")); err != nil {
			t.Fatalf("Append returned %v, want no error", err)
		}
	}
	o := NewOutbox()
	l.Subscribe(o, 4, response(1))
	l.Subscribe(o, 2, response(2))
	if _, err := l.Append(reply("y")); err != nil {
		t.Fatalf("Append returned %v, want no error", err)
	}

	var got []string
	for range 2 + 2 + 4 + 1 {
		f := nextFrame(t, o)
		if f.ID != nil {
			got = append(got, "response")
			continue
		}
		got = append(got, string(rune('0'+f.Params.Seq)))
	}
	want := []string{"response", "5", "6", "response", "3", "4", "5", "6", "7"}
	if len(got) != len(want) {
		t.Fatalf("frames are %q, want %q", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("frames are %q, want %q", got, want)
		}
	}
	assertNothingQueued(t, o)
}

func TestNoEventFollowsTheUnsubscribeResponse(t *testing.T) {
	for range 20 {
		l := NewEventLog("s-1", nil, fixedClock)
		o := NewOutbox()
		l.Subscribe(o, 0, response(1))

		stop := make(chan struct{})
		var wg sync.WaitGroup
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				if _, err := l.Append(reply("x")); err != nil {
					t.Errorf("Append returned %v, want no error", err)
					return
				}
			}
		}()
		time.Sleep(time.Millisecond)
		l.Unsubscribe(o, response(2))
		time.Sleep(time.Millisecond)
		close(stop)
		wg.Wait()

		if f := nextFrame(t, o); f.ID == nil || *f.ID != 1 {
			t.Fatalf("the first frame is %+v, want the subscribe response", f)
		}
		last := int64(0)
		for {
			f := nextFrame(t, o)
			if f.ID != nil {
				if *f.ID != 2 {
					t.Fatalf("found the response %d, want the unsubscribe response 2", *f.ID)
				}
				break
			}
			if f.Params.Seq != last+1 {
				t.Fatalf("received event %d after %d, want %d", f.Params.Seq, last, last+1)
			}
			last = f.Params.Seq
		}
		assertNothingQueued(t, o)
	}
}

func TestTheOutboxKeepsFramesInOrder(t *testing.T) {
	o := NewOutbox()
	o.PushResponse(response(1))
	o.PushEvent([]byte(`{"jsonrpc":"2.0","method":"session.event","params":{"seq":1}}`))
	o.PushResponse(response(2))

	if f := nextFrame(t, o); f.ID == nil || *f.ID != 1 {
		t.Errorf("the first frame is %+v, want response 1", f)
	}
	if f := nextFrame(t, o); f.Params.Seq != 1 {
		t.Errorf("the second frame is %+v, want event 1", f)
	}
	if f := nextFrame(t, o); f.ID == nil || *f.ID != 2 {
		t.Errorf("the third frame is %+v, want response 2", f)
	}
}

func TestAnOutboxPassingTheLimitIsClosed(t *testing.T) {
	o := NewOutbox()
	event := []byte(`{"jsonrpc":"2.0","method":"session.event","params":{"seq":1}}`)
	for range MaxQueuedEvents {
		o.PushEvent(event)
	}
	o.PushResponse(response(1))
	select {
	case <-o.Done():
		t.Fatalf("the outbox closed at %d queued events, want it open", MaxQueuedEvents)
	default:
	}

	o.PushEvent(event)
	select {
	case <-o.Done():
	default:
		t.Fatalf("the outbox is open with %d queued events, want it closed", MaxQueuedEvents+1)
	}
	if _, err := o.Next(context.Background()); !errors.Is(err, ErrOutboxClosed) {
		t.Errorf("Next on a closed outbox returned %v, want ErrOutboxClosed", err)
	}
}

func TestSendingFramesMakesRoomInTheOutbox(t *testing.T) {
	o := NewOutbox()
	event := []byte(`{"jsonrpc":"2.0","method":"session.event","params":{"seq":1}}`)
	for range MaxQueuedEvents {
		o.PushEvent(event)
	}
	nextFrame(t, o)
	o.PushEvent(event)

	select {
	case <-o.Done():
		t.Error("the outbox closed after a frame was sent and one more was queued, want it open")
	default:
	}
}

func TestAClosedOutboxStopsTheEventLogSendingToIt(t *testing.T) {
	l := NewEventLog("s-1", nil, fixedClock)
	o := NewOutbox()
	l.Subscribe(o, 0, response(1))
	o.Close()

	if _, err := l.Append(reply("x")); err != nil {
		t.Fatalf("Append returned %v, want no error", err)
	}
	if got := l.subscribers(); got != 0 {
		t.Errorf("the log has %d subscribers after its only one closed, want 0", got)
	}
}

type failingRecorder struct {
	fail     bool
	recorded []int64
	t        *testing.T
}

func (r *failingRecorder) Record(e Event, line []byte) error {
	if r.fail {
		return errors.New("disk full")
	}
	if !json.Valid(line) {
		r.t.Errorf("recorded line %s is not JSON", line)
	}
	r.recorded = append(r.recorded, e.Seq)
	return nil
}

func TestAnEventIsRecordedBeforeItIsSent(t *testing.T) {
	rec := &failingRecorder{t: t}
	l := NewEventLog("s-1", rec, fixedClock)
	o := NewOutbox()
	l.Subscribe(o, 0, response(1))
	nextFrame(t, o)

	if _, err := l.Append(reply("x")); err != nil {
		t.Fatalf("Append returned %v, want no error", err)
	}
	if len(rec.recorded) != 1 || rec.recorded[0] != 1 {
		t.Errorf("recorded %v, want event 1", rec.recorded)
	}
	if f := nextFrame(t, o); f.Params.Seq != 1 {
		t.Errorf("sent %+v, want event 1", f)
	}
}

func TestAnEventThatCannotBeRecordedIsNotSent(t *testing.T) {
	rec := &failingRecorder{t: t, fail: true}
	l := NewEventLog("s-1", rec, fixedClock)
	o := NewOutbox()
	l.Subscribe(o, 0, response(1))
	nextFrame(t, o)

	if _, err := l.Append(reply("x")); err == nil {
		t.Fatal("Append returned no error when the record failed, want one")
	}
	if got := l.LastSeq(); got != 0 {
		t.Errorf("the last sequence number is %d, want 0", got)
	}
	assertNothingQueued(t, o)

	rec.fail = false
	e, err := l.Append(reply("y"))
	if err != nil {
		t.Fatalf("Append returned %v, want no error", err)
	}
	if e.Seq != 1 {
		t.Errorf("the next event is numbered %d, want 1", e.Seq)
	}
}

func assertNothingQueued(t *testing.T, o *Outbox) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if data, err := o.Next(ctx); err == nil {
		t.Errorf("found the frame %s queued, want none", data)
	}
}

func TestAnEventSentWithoutRecordingIsNumberedAndSent(t *testing.T) {
	rec := &failingRecorder{t: t}
	l := NewEventLog("s-1", rec, fixedClock)
	if _, err := l.Append(reply("x")); err != nil {
		t.Fatalf("Append returned %v, want no error", err)
	}
	o := NewOutbox()
	l.Subscribe(o, 0, response(1))
	nextFrame(t, o)
	nextFrame(t, o)

	sent := l.Send(Event{Kind: KindState, State: StateFailed, Message: "The transcript couldn't be written."})

	if sent.Seq != 2 || sent.Session != "s-1" {
		t.Errorf("the sent event is %+v, want event 2 of s-1", sent)
	}
	if f := nextFrame(t, o); f.Params.Seq != 2 {
		t.Errorf("sent %+v, want event 2", f)
	}
	if len(rec.recorded) != 1 {
		t.Errorf("recorded %v, want only event 1", rec.recorded)
	}
	late := NewOutbox()
	l.Subscribe(late, 0, response(2))
	nextFrame(t, late)
	nextFrame(t, late)
	if f := nextFrame(t, late); f.Params.Seq != 2 {
		t.Errorf("replay sent %+v, want event 2", f)
	}
}

func TestReplayingMoreEventsThanTheLimitKeepsTheOutboxOpen(t *testing.T) {
	l := NewEventLog("s-1", nil, fixedClock)
	total := MaxQueuedEvents + 50
	for range total {
		if _, err := l.Append(reply("x")); err != nil {
			t.Fatalf("Append returned %v", err)
		}
	}
	o := NewOutbox()

	l.Subscribe(o, 0, response(1))

	select {
	case <-o.Done():
		t.Fatalf("replaying %d events closed the outbox, want it open", total)
	default:
	}
	if f := nextFrame(t, o); f.ID == nil || *f.ID != 1 {
		t.Fatalf("the first frame is %+v, want the response", f)
	}
	for want := int64(1); want <= int64(total); want++ {
		if f := nextFrame(t, o); f.Params.Seq != want {
			t.Fatalf("frame %d holds event %d, want %d", want, f.Params.Seq, want)
		}
	}
}

func TestLiveEventsAfterAReplayStillCountTowardsTheLimit(t *testing.T) {
	l := NewEventLog("s-1", nil, fixedClock)
	for range 100 {
		if _, err := l.Append(reply("x")); err != nil {
			t.Fatalf("Append returned %v", err)
		}
	}
	o := NewOutbox()
	l.Subscribe(o, 0, nil)

	for range MaxQueuedEvents {
		if _, err := l.Append(reply("y")); err != nil {
			t.Fatalf("Append returned %v", err)
		}
	}
	select {
	case <-o.Done():
		t.Fatalf("the outbox closed at %d live events, want it open", MaxQueuedEvents)
	default:
	}
	if _, err := l.Append(reply("z")); err != nil {
		t.Fatalf("Append returned %v", err)
	}
	select {
	case <-o.Done():
	default:
		t.Fatalf("the outbox is open with %d live events queued, want it closed", MaxQueuedEvents+1)
	}
}

func TestAClosedOutboxLeavesASessionWithNoNextEvent(t *testing.T) {
	l := NewEventLog("s-1", nil, fixedClock)
	if _, err := l.Append(Event{Kind: KindState, State: StateStopped}); err != nil {
		t.Fatalf("Append returned %v", err)
	}
	o := NewOutbox()
	l.Subscribe(o, 0, nil)

	o.Close()

	deadline := time.Now().Add(waitLimit)
	for l.subscribers() != 0 {
		if time.Now().After(deadline) {
			t.Fatalf("the ended session still holds %d subscribers after their outbox closed, want none", l.subscribers())
		}
		time.Sleep(time.Millisecond)
	}
}
