package service

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const restartedMessage = "The service restarted."

// Header is a transcript's first line: what is known about a session when it is created.
type Header struct {
	Session string    `json:"session"`
	Folder  string    `json:"folder"`
	Created time.Time `json:"created"`
}

// Summary is a transcript's header with its last state and the number of its last event.
type Summary struct {
	Header
	State   State
	Message string
	LastSeq int64
}

type transcriptFile interface {
	io.Writer
	Sync() error
	Close() error
}

// Transcript writes a session's events to its transcript file.
type Transcript struct {
	mu       sync.Mutex
	file     transcriptFile
	closed   bool
	closeErr error
}

var errTranscriptClosed = errors.New("the transcript is closed")

// TranscriptPath returns where the transcript of session lives in the service's folder.
func TranscriptPath(serviceDir, session string) string {
	return filepath.Join(serviceDir, "sessions", session, "transcript.jsonl")
}

// CreateTranscript creates the transcript for h's session in the service's folder and writes its header.
// It fails if the transcript already exists.
func CreateTranscript(serviceDir string, h Header) (*Transcript, error) {
	path := TranscriptPath(serviceDir, h.Session)
	for _, dir := range []string{filepath.Dir(filepath.Dir(path)), filepath.Dir(path)} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, err
		}
		if err := os.Chmod(dir, 0o700); err != nil { //nolint:gosec // a folder needs its search bit
			return nil, err
		}
	}
	line, err := json.Marshal(h)
	if err != nil {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL|os.O_APPEND, 0o600) //nolint:gosec // a path inside the service's own folder
	if err != nil {
		return nil, err
	}
	if _, err := f.Write(append(line, '\n')); err != nil {
		_ = f.Close() // the write's error is the one to report
		return nil, err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close() // the sync's error is the one to report
		return nil, err
	}
	return &Transcript{file: f}, nil
}

// Record writes one event's line with a single write, and syncs the file after a state or turn end.
// It closes the file after a failed write, or once the session has stopped or failed.
func (t *Transcript) Record(e Event, line []byte) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.closed {
		return errTranscriptClosed
	}
	buf := make([]byte, 0, len(line)+1)
	buf = append(append(buf, line...), '\n')
	if _, err := t.file.Write(buf); err != nil {
		_ = t.close() // the write's error is the one to report
		return err
	}
	if e.Kind != KindState && e.Kind != KindTurnEnd {
		return nil
	}
	if err := t.file.Sync(); err != nil {
		_ = t.close() // the sync's error is the one to report
		return err
	}
	if e.Kind == KindState && e.State.final() {
		t.closeErr = t.close()
	}
	return nil
}

// Close closes the transcript file, unless Record already has. It returns any error from that
// close, or from Record's.
func (t *Transcript) Close() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if err := t.close(); err != nil {
		return err
	}
	err := t.closeErr
	t.closeErr = nil
	return err
}

func (t *Transcript) close() error {
	if t.closed {
		return nil
	}
	t.closed = true
	return t.file.Close()
}

// ReadSummary reads a transcript's header and, from its end, its last state and last event number.
func ReadSummary(path string) (Summary, error) {
	sum, _, err := summarise(path)
	return sum, err
}

// RecoverTranscript summarises the transcript of a session from an earlier run. Unless it ended
// stopped or failed, it cuts any partial last line and appends a stopped state saying the
// service restarted.
func RecoverTranscript(path string, now func() time.Time) (Summary, error) {
	sum, complete, err := summarise(path)
	if err != nil || sum.State.final() {
		return sum, err
	}
	if err := os.Truncate(path, complete); err != nil {
		return Summary{}, err
	}
	e := Event{
		Seq:     sum.LastSeq + 1,
		Session: sum.Session,
		Time:    now(),
		Kind:    KindState,
		State:   StateStopped,
		Message: restartedMessage,
	}
	line, err := json.Marshal(e)
	if err != nil {
		return Summary{}, err
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND, 0o600) //nolint:gosec // a transcript in the service's own folder
	if err != nil {
		return Summary{}, err
	}
	t := &Transcript{file: f}
	if err := t.Record(e, line); err != nil {
		_ = t.Close() // the write's error is the one to report
		return Summary{}, err
	}
	if err := t.Close(); err != nil {
		return Summary{}, err
	}
	sum.State, sum.Message, sum.LastSeq = e.State, e.Message, e.Seq
	return sum, nil
}

// ReadTranscriptEvents reads every complete event line of a transcript, in order.
func ReadTranscriptEvents(path string) ([]Event, error) {
	f, err := os.Open(path) //nolint:gosec // a transcript in the service's own folder
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }() // read-only
	r := bufio.NewReader(f)
	if _, err := readHeader(r); err != nil {
		return nil, err
	}
	var events []Event
	for {
		line, err := r.ReadBytes('\n')
		if errors.Is(err, io.EOF) {
			return events, nil
		}
		if err != nil {
			return nil, err
		}
		var e Event
		if err := json.Unmarshal(line, &e); err != nil {
			return nil, fmt.Errorf("reading %s: %w", path, err)
		}
		events = append(events, e)
	}
}

func readHeader(r *bufio.Reader) (Header, error) {
	line, err := r.ReadBytes('\n')
	if err != nil {
		return Header{}, fmt.Errorf("the transcript has no complete header: %w", err)
	}
	var h Header
	if err := json.Unmarshal(line, &h); err != nil || h.Session == "" {
		return Header{}, fmt.Errorf("the transcript's first line is not a header: %q", bytes.TrimSpace(line))
	}
	return h, nil
}

// summarise returns the transcript's summary and the length of its complete lines.
func summarise(path string) (Summary, int64, error) {
	f, err := os.Open(path) //nolint:gosec // a transcript in the service's own folder
	if err != nil {
		return Summary{}, 0, err
	}
	defer func() { _ = f.Close() }() // read-only
	r := bufio.NewReader(f)
	h, err := readHeader(r)
	if err != nil {
		return Summary{}, 0, err
	}
	headerLen, err := f.Seek(0, io.SeekCurrent)
	if err != nil {
		return Summary{}, 0, err
	}
	headerLen -= int64(r.Buffered())
	info, err := f.Stat()
	if err != nil {
		return Summary{}, 0, err
	}

	sum := Summary{Header: h}
	complete := int64(-1)
	seenSeq := false
	err = linesBackward(f, headerLen, info.Size(), func(line []byte, end int64) bool {
		if complete < 0 {
			complete = end
		}
		var e struct {
			Seq     int64  `json:"seq"`
			Kind    string `json:"kind"`
			State   State  `json:"state"`
			Message string `json:"message"`
		}
		if json.Unmarshal(line, &e) != nil {
			return true
		}
		if !seenSeq {
			sum.LastSeq, seenSeq = e.Seq, true
		}
		if e.Kind == KindState {
			sum.State, sum.Message = e.State, e.Message
			return false
		}
		return true
	})
	if err != nil {
		return Summary{}, 0, err
	}
	if complete < 0 {
		complete = headerLen
	}
	return sum, complete, nil
}

const backwardChunk = 64 * 1024

// linesBackward calls visit with each complete line between start and size, last first, and
// the offset just past it, until visit returns false. A last line with no newline is skipped.
func linesBackward(f *os.File, start, size int64, visit func(line []byte, end int64) bool) error {
	var tail []byte
	pos := size
	end := int64(-1)
	for pos > start {
		n := min(int64(backwardChunk), pos-start)
		pos -= n
		chunk := make([]byte, n)
		if _, err := f.ReadAt(chunk, pos); err != nil {
			return err
		}
		tail = append(chunk, tail...)
		for {
			i := bytes.LastIndexByte(tail, '\n')
			if i < 0 {
				break
			}
			if end < 0 {
				end = pos + int64(i) + 1
				tail = tail[:i]
				continue
			}
			line := tail[i+1:]
			lineEnd := pos + int64(len(tail)) + 1
			tail = tail[:i]
			if len(bytes.TrimSpace(line)) > 0 && !visit(line, lineEnd) {
				return nil
			}
		}
	}
	if end >= 0 && len(bytes.TrimSpace(tail)) > 0 {
		visit(tail, pos+int64(len(tail))+1)
	}
	return nil
}
