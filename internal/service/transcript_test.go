package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var created = time.Date(2026, 12, 2, 9, 0, 0, 0, time.UTC)

func newTranscript(t *testing.T) (*Transcript, string) {
	t.Helper()
	dir := t.TempDir()
	tr, err := CreateTranscript(dir, Header{Session: "s-1", Folder: "/work/project", Created: created})
	if err != nil {
		t.Fatalf("CreateTranscript returned %v, want no error", err)
	}
	t.Cleanup(func() { _ = tr.Close() }) // a second Close after a test's own is harmless
	return tr, dir
}

func readLines(t *testing.T, path string) []string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	text := strings.TrimSuffix(string(data), "\n")
	if text == "" {
		return nil
	}
	return strings.Split(text, "\n")
}

func TestTheTranscriptBeginsWithItsHeader(t *testing.T) {
	_, dir := newTranscript(t)
	path := TranscriptPath(dir, "s-1")

	lines := readLines(t, path)
	if len(lines) != 1 {
		t.Fatalf("the transcript has %d lines, want just the header", len(lines))
	}
	var h Header
	if err := json.Unmarshal([]byte(lines[0]), &h); err != nil {
		t.Fatalf("the header %s is not JSON: %v", lines[0], err)
	}
	if h.Session != "s-1" || h.Folder != "/work/project" || !h.Created.Equal(created) {
		t.Errorf("the header is %+v, want s-1 in /work/project created %v", h, created)
	}
	want := `{"session":"s-1","folder":"/work/project","created":"2026-12-02T09:00:00Z"}`
	if lines[0] != want {
		t.Errorf("the header line is %s, want %s", lines[0], want)
	}
}

func TestTheTranscriptAndItsFolderArePrivate(t *testing.T) {
	_, dir := newTranscript(t)
	path := TranscriptPath(dir, "s-1")

	for _, folder := range []string{filepath.Join(dir, "sessions"), filepath.Dir(path)} {
		info, err := os.Stat(folder)
		if err != nil {
			t.Fatalf("reading %s: %v", folder, err)
		}
		if got := info.Mode().Perm(); got != 0o700 {
			t.Errorf("%s has permissions %v, want 0700", folder, got)
		}
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	if got := info.Mode().Perm(); got != 0o600 {
		t.Errorf("the transcript has permissions %v, want 0600", got)
	}
}

func TestATranscriptIsNeverCreatedTwice(t *testing.T) {
	_, dir := newTranscript(t)
	if _, err := CreateTranscript(dir, Header{Session: "s-1", Folder: "/elsewhere", Created: created}); err == nil {
		t.Error("CreateTranscript over an existing transcript returned no error, want one")
	}
}

func TestEachEventIsWrittenAsOneLineBeforeItIsSent(t *testing.T) {
	tr, dir := newTranscript(t)
	path := TranscriptPath(dir, "s-1")
	l := NewEventLog("s-1", tr, fixedClock)
	o := NewOutbox()
	l.Subscribe(o, 0, response(1))
	nextFrame(t, o)

	sent := []Event{
		{Kind: KindState, State: StateStarting},
		reply("Hello"),
		reply("line one\nline two"),
		{Kind: KindTurnEnd, Reason: "finished"},
	}
	for i, e := range sent {
		if _, err := l.Append(e); err != nil {
			t.Fatalf("Append returned %v, want no error", err)
		}
		f := nextFrame(t, o)
		lines := readLines(t, path)
		if len(lines) != i+2 {
			t.Fatalf("after event %d was sent the transcript has %d lines, want %d", f.Params.Seq, len(lines), i+2)
		}
		var got Event
		if err := json.Unmarshal([]byte(lines[i+1]), &got); err != nil {
			t.Fatalf("line %d, %s, is not an event: %v", i+2, lines[i+1], err)
		}
		if got.Seq != int64(i+1) || got.Kind != e.Kind || got.Text != e.Text {
			t.Errorf("line %d holds %+v, want event %d %+v", i+2, got, i+1, e)
		}
	}
}

type countingFile struct {
	bytes.Buffer
	writes   int
	syncs    int
	failNext bool
	closes   int
}

func (c *countingFile) Write(p []byte) (int, error) {
	if c.failNext {
		return 0, errors.New("no space left on device")
	}
	c.writes++
	return c.Buffer.Write(p)
}

func (c *countingFile) Sync() error {
	c.syncs++
	return nil
}

func (c *countingFile) Close() error {
	c.closes++
	return nil
}

func TestEachEventIsOneWriteAndStatesAndTurnEndsAreSynced(t *testing.T) {
	tr, _ := newTranscript(t)
	file := &countingFile{}
	tr.file = file

	steps := []struct {
		event Event
		sync  bool
	}{
		{Event{Kind: KindState, State: StateReady}, true},
		{reply("a"), false},
		{Event{Kind: KindThought, Text: "b"}, false},
		{Event{Kind: KindToolCall, ToolCall: "c", Title: "t", ToolKind: "read", Status: "pending"}, false},
		{Event{Kind: KindPermissionRequest, Request: "r", Title: "t", Options: []Option{{ID: "a", Name: "A", Kind: "allow_once"}}}, false},
		{Event{Kind: KindTurnEnd, Reason: "finished"}, true},
	}
	for i, step := range steps {
		step.event.Seq = int64(i + 1)
		line, err := json.Marshal(step.event)
		if err != nil {
			t.Fatalf("encoding %+v: %v", step.event, err)
		}
		writes, syncs := file.writes, file.syncs
		if err := tr.Record(step.event, line); err != nil {
			t.Fatalf("Record returned %v, want no error", err)
		}
		if got := file.writes - writes; got != 1 {
			t.Errorf("recording a %s event made %d writes, want 1", step.event.Kind, got)
		}
		wantSyncs := 0
		if step.sync {
			wantSyncs = 1
		}
		if got := file.syncs - syncs; got != wantSyncs {
			t.Errorf("recording a %s event synced %d times, want %d", step.event.Kind, got, wantSyncs)
		}
	}
	if got := strings.Count(file.String(), "\n"); got != len(steps) {
		t.Errorf("wrote %d lines, want %d", got, len(steps))
	}
}

func TestAFailedWriteIsReportedToTheCaller(t *testing.T) {
	tr, _ := newTranscript(t)
	tr.file = &countingFile{failNext: true}
	l := NewEventLog("s-1", tr, fixedClock)
	o := NewOutbox()
	l.Subscribe(o, 0, response(1))
	nextFrame(t, o)

	_, err := l.Append(Event{Kind: KindState, State: StateReady})
	if err == nil || !strings.Contains(err.Error(), "no space left on device") {
		t.Errorf("Append returned %v, want the write's error", err)
	}
	assertNothingQueued(t, o)
}

func writeTranscript(t *testing.T, lines ...string) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "sessions", "s-1")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatalf("creating %s: %v", dir, err)
	}
	path := filepath.Join(dir, "transcript.jsonl")
	if err := os.WriteFile(path, []byte(strings.Join(lines, "")), 0o600); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
	return path
}

const headerLine = `{"session":"s-1","folder":"/work/project","created":"2026-12-02T09:00:00Z"}` + "\n"

func stateLine(seq int, state, message string) string {
	e := Event{Seq: int64(seq), Session: "s-1", Time: fixedTime, Kind: KindState, State: State(state), Message: message}
	data, err := json.Marshal(e)
	if err != nil {
		panic(err)
	}
	return string(data) + "\n"
}

func replyLine(seq int, text string) string {
	data, err := json.Marshal(Event{Seq: int64(seq), Session: "s-1", Time: fixedTime, Kind: KindReply, Text: text})
	if err != nil {
		panic(err)
	}
	return string(data) + "\n"
}

func TestATranscriptIsListedFromItsHeaderAndLastStateWithoutReadingItsEvents(t *testing.T) {
	path := writeTranscript(t,
		headerLine,
		stateLine(1, "starting", ""),
		"this line is not an event and is never read\n",
		stateLine(3, "ready", ""),
		"{also not an event\n",
		stateLine(5, "failed", "Claude Code stopped unexpectedly"),
		replyLine(6, "late"),
	)

	sum, err := ReadSummary(path)
	if err != nil {
		t.Fatalf("ReadSummary returned %v, want no error", err)
	}
	if sum.Session != "s-1" || sum.Folder != "/work/project" || !sum.Created.Equal(created) {
		t.Errorf("the header is %+v, want s-1 in /work/project created %v", sum.Header, created)
	}
	if sum.State != StateFailed || sum.Message != "Claude Code stopped unexpectedly" {
		t.Errorf("the last state is %q with %q, want failed with its message", sum.State, sum.Message)
	}
	if sum.LastSeq != 6 {
		t.Errorf("the last sequence number is %d, want 6", sum.LastSeq)
	}
}

func TestATranscriptsEventsAreReadBack(t *testing.T) {
	path := writeTranscript(t,
		headerLine,
		stateLine(1, "starting", ""),
		replyLine(2, "Hello"),
		`{"seq":3,"session":"s-1","ki`,
	)

	events, err := ReadTranscriptEvents(path)
	if err != nil {
		t.Fatalf("ReadTranscriptEvents returned %v, want no error", err)
	}
	if len(events) != 2 || events[0].State != StateStarting || events[1].Text != "Hello" {
		t.Errorf("events are %+v, want starting then the reply, without the cut-off line", events)
	}
}

func TestRecoveringCutsAPartialLastLineThenAppendsStopped(t *testing.T) {
	path := writeTranscript(t,
		headerLine,
		stateLine(1, "starting", ""),
		stateLine(2, "ready", ""),
		replyLine(3, "Hel"),
		`{"seq":4,"session":"s-1","time":"2026-12-02T09:30:00Z","kind":"reply","te`,
	)

	sum, err := RecoverTranscript(path, fixedClock)
	if err != nil {
		t.Fatalf("RecoverTranscript returned %v, want no error", err)
	}
	if sum.State != StateStopped || sum.Message != "The service restarted." || sum.LastSeq != 4 {
		t.Errorf("the summary is %+v, want stopped at 4 saying the service restarted", sum)
	}
	lines := readLines(t, path)
	if len(lines) != 5 {
		t.Fatalf("the transcript has %d lines, want 5: %q", len(lines), lines)
	}
	var last Event
	if err := json.Unmarshal([]byte(lines[4]), &last); err != nil {
		t.Fatalf("the appended line %s is not an event: %v", lines[4], err)
	}
	if last.Seq != 4 || last.Kind != KindState || last.State != StateStopped || last.Message != "The service restarted." || last.Session != "s-1" {
		t.Errorf("the appended event is %+v, want state stopped, 4, saying the service restarted", last)
	}
	for i, line := range lines {
		if !json.Valid([]byte(line)) {
			t.Errorf("line %d, %s, is not JSON", i+1, line)
		}
	}
}

func TestTwoRestartsInARowAppendOnlyOnce(t *testing.T) {
	path := writeTranscript(t, headerLine, stateLine(1, "starting", ""), stateLine(2, "ready", ""), `{"seq":3`)

	if _, err := RecoverTranscript(path, fixedClock); err != nil {
		t.Fatalf("the first RecoverTranscript returned %v, want no error", err)
	}
	once, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	sum, err := RecoverTranscript(path, fixedClock)
	if err != nil {
		t.Fatalf("the second RecoverTranscript returned %v, want no error", err)
	}
	twice, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	if !bytes.Equal(once, twice) {
		t.Errorf("the second restart changed the transcript from %q to %q, want it unchanged", once, twice)
	}
	if sum.State != StateStopped || sum.LastSeq != 3 {
		t.Errorf("the second summary is %+v, want stopped at 3", sum)
	}
}

func TestRecoveringAnEndedTranscriptChangesNothing(t *testing.T) {
	for _, state := range []string{"stopped", "failed"} {
		t.Run(state, func(t *testing.T) {
			path := writeTranscript(t, headerLine, stateLine(1, "starting", ""), stateLine(2, state, "done"))
			before, err := os.ReadFile(path)
			if err != nil {
				t.Fatalf("reading %s: %v", path, err)
			}
			sum, err := RecoverTranscript(path, fixedClock)
			if err != nil {
				t.Fatalf("RecoverTranscript returned %v, want no error", err)
			}
			after, err := os.ReadFile(path)
			if err != nil {
				t.Fatalf("reading %s: %v", path, err)
			}
			if !bytes.Equal(before, after) {
				t.Errorf("the transcript changed from %q to %q, want it unchanged", before, after)
			}
			if string(sum.State) != state || sum.Message != "done" || sum.LastSeq != 2 {
				t.Errorf("the summary is %+v, want %s at 2", sum, state)
			}
		})
	}
}

func TestRecoveringAHeaderOnlyTranscript(t *testing.T) {
	path := writeTranscript(t, headerLine)

	sum, err := RecoverTranscript(path, fixedClock)
	if err != nil {
		t.Fatalf("RecoverTranscript returned %v, want no error", err)
	}
	if sum.State != StateStopped || sum.LastSeq != 1 {
		t.Errorf("the summary is %+v, want stopped at 1", sum)
	}
}

func TestATranscriptWithoutAHeaderIsAnError(t *testing.T) {
	path := writeTranscript(t, "not a header\n")
	if _, err := ReadSummary(path); err == nil {
		t.Error("ReadSummary returned no error for a transcript without a header, want one")
	}
}

func TestReadingAFrameFromTheOutboxStillWorksAfterRecording(t *testing.T) {
	tr, _ := newTranscript(t)
	l := NewEventLog("s-1", tr, fixedClock)
	o := NewOutbox()
	l.Subscribe(o, 0, response(1))
	if _, err := l.Append(Event{Kind: KindState, State: StateStarting}); err != nil {
		t.Fatalf("Append returned %v, want no error", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
	defer cancel()
	for range 2 {
		if _, err := o.Next(ctx); err != nil {
			t.Fatalf("Next returned %v, want a frame", err)
		}
	}
}

func TestALongTranscriptIsListedAcrossManyChunks(t *testing.T) {
	lines := []string{headerLine, stateLine(1, "starting", ""), stateLine(2, "ready", "")}
	long := strings.Repeat("word ", 40)
	for seq := 3; seq <= 3000; seq++ {
		lines = append(lines, replyLine(seq, long))
	}
	lines = append(lines, `{"seq":3001,"kind":"rep`)
	path := writeTranscript(t, lines...)

	sum, err := RecoverTranscript(path, fixedClock)
	if err != nil {
		t.Fatalf("RecoverTranscript returned %v, want no error", err)
	}
	if sum.LastSeq != 3001 || sum.State != StateStopped {
		t.Errorf("the summary is %+v, want stopped at 3001", sum)
	}
	events, err := ReadTranscriptEvents(path)
	if err != nil {
		t.Fatalf("ReadTranscriptEvents returned %v, want no error", err)
	}
	if len(events) != 3001 || events[1].State != StateReady || events[3000].State != StateStopped {
		t.Errorf("read %d events, want 3001 ending in stopped", len(events))
	}
}

func TestATranscriptIsClosedOnceItsSessionEnds(t *testing.T) {
	for _, state := range []State{StateStopped, StateFailed} {
		t.Run(string(state), func(t *testing.T) {
			tr, _ := newTranscript(t)
			file := &countingFile{}
			tr.file = file
			e := Event{Seq: 1, Kind: KindState, State: state}
			line, err := json.Marshal(e)
			if err != nil {
				t.Fatalf("encoding %+v: %v", e, err)
			}

			if err := tr.Record(e, line); err != nil {
				t.Fatalf("Record returned %v, want no error", err)
			}
			if file.closes != 1 {
				t.Errorf("the file was closed %d times after the %s state, want once", file.closes, state)
			}
			if err := tr.Close(); err != nil {
				t.Errorf("Close returned %v, want no error", err)
			}
			if file.closes != 1 {
				t.Errorf("the file was closed %d times after Close, want once", file.closes)
			}
		})
	}
}

func TestATranscriptIsClosedOnceAWriteFails(t *testing.T) {
	tr, _ := newTranscript(t)
	file := &countingFile{failNext: true}
	tr.file = file

	if err := tr.Record(reply("a"), []byte(`{"kind":"reply"}`)); err == nil {
		t.Fatal("Record returned no error, want the write's")
	}

	if file.closes != 1 {
		t.Errorf("the file was closed %d times after a failed write, want once", file.closes)
	}
}

type unclosableFile struct {
	countingFile
}

func (u *unclosableFile) Close() error {
	u.closes++
	return errors.New("input/output error")
}

func TestAFinalStateIsRecordedThoughItsFileFailsToClose(t *testing.T) {
	tr, _ := newTranscript(t)
	file := &unclosableFile{}
	tr.file = file
	e := Event{Seq: 1, Kind: KindState, State: StateStopped}
	line, err := json.Marshal(e)
	if err != nil {
		t.Fatalf("encoding %+v: %v", e, err)
	}

	if err := tr.Record(e, line); err != nil {
		t.Errorf("Record returned %v, want no error, because the state was written and synced", err)
	}
	if err := tr.Close(); err == nil || !strings.Contains(err.Error(), "input/output error") {
		t.Errorf("Close returned %v, want the close's error", err)
	}
	if file.closes != 1 {
		t.Errorf("the file was closed %d times, want once", file.closes)
	}
}
