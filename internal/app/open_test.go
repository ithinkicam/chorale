package app_test

import (
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/app"
	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

const turns = 2000

// sizedModel remembers the size of the transcript the app last drew.
type sizedModel struct {
	tea.Model
	size *transcriptSize
}

type transcriptSize struct {
	mu                      sync.Mutex
	entries, wraps, layouts int
}

func (s *transcriptSize) note(m tea.Model) {
	entries, wraps, layouts := m.(app.Model).TranscriptSize()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.entries, s.wraps, s.layouts = entries, wraps, layouts
}

func (s *transcriptSize) get() (entries, wraps, layouts int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.entries, s.wraps, s.layouts
}

func (m sizedModel) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	next, cmd := m.Model.Update(msg)
	m.size.note(next)
	return sizedModel{Model: next, size: m.size}, cmd
}

func (m sizedModel) View() tea.View {
	m.size.note(m.Model)
	return m.Model.View()
}

func manyTurnsScript() string {
	var prompts []string
	for i := 1; i <= turns; i++ {
		prompts = append(prompts, fmt.Sprintf(`{"steps": [{"reply": "answer %d, first. "}, {"reply": "second. "}, {"reply": "third."}]}`, i))
	}
	return `{"prompts": [` + strings.Join(prompts, ",") + `]}`
}

func TestOpeningASessionWithTenThousandEvents(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: manyTurnsScript(), Folder: goldenFolder(t)})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	svc.PromptMany(t, id, turns)

	size := &transcriptSize{}
	started := time.Now()
	a := termtest.StartApp(t, svc, termtest.AppOptions{
		Options: screen60x20, Folder: svc.Folder,
		Wrap: func(m tea.Model) tea.Model { return sizedModel{Model: m, size: size} },
	})
	a.WaitForText(fmt.Sprintf("answer %d, first.", turns))
	if took := time.Since(started); took > 5*time.Second {
		t.Errorf("the first full screen took %v, want at most 5 seconds", took)
	}

	entries, wraps, layouts := size.get()
	if entries < turns {
		t.Fatalf("the transcript holds %d entries, want at least %d", entries, turns)
	}
	t.Logf("%d entries wrapped %d times over %d layouts", entries, wraps, layouts)
	if wraps > entries+layouts {
		t.Errorf("opening the session wrapped entries %d times for %d entries and %d layouts, want at most one wrap per entry plus one per layout", wraps, entries, layouts)
	}
}
