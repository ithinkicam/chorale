package app_test

import (
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/app"
	"github.com/ithinkicam/chorale/internal/termtest"
)

const (
	tooSmallWords = "Chorale needs at least 60 by 20."
	tooSmallKeys  = "Ctrl-C quit"
	keptWords     = "Your prompt is kept."
)

func TestStartedAt40Columns(t *testing.T) {
	mt := termtest.StartModel(t, app.New(), termtest.Options{Width: 40, Height: 20})
	mt.WaitForText(tooSmallWords)
	mt.WaitForText(tooSmallKeys)
	mt.RequireGolden()
	assertViewFits(t, mt, 40, 20)
}

func TestStartedAt15Rows(t *testing.T) {
	mt := termtest.StartModel(t, app.New(), termtest.Options{Width: 80, Height: 15})
	mt.WaitForText(tooSmallWords)
	mt.WaitForText(tooSmallKeys)
	mt.RequireGolden()
	assertViewFits(t, mt, 80, 15)
}

func TestMessageWrapsInATinyWindow(t *testing.T) {
	mt := termtest.StartModel(t, app.New(), termtest.Options{Width: 20, Height: 10})
	mt.WaitFor("the wrapped message", func(screen string) bool {
		return strings.Contains(joinWithSpaces(screen), tooSmallWords)
	})
	mt.WaitForText(tooSmallKeys)
	mt.RequireGolden()
	assertViewFits(t, mt, 20, 10)
}

func TestTooSmallSnapshotWithColourOff(t *testing.T) {
	mt := termtest.StartModel(t, app.New(), termtest.Options{Width: 40, Height: 20, NoColor: true})
	mt.WaitForText(tooSmallWords)
	mt.WaitForText(tooSmallKeys)
	mt.RequireGolden()
}

func TestWindowWidenedTo60Columns(t *testing.T) {
	mt := termtest.StartModel(t, app.New(), termtest.Options{Width: 40, Height: 20})
	mt.WaitForText(tooSmallWords)

	mt.Resize(60, 20)
	mt.WaitFor("the empty session list", func(screen string) bool {
		return strings.Contains(screen, titleWords) &&
			strings.Contains(screen, emptyWords) &&
			strings.Contains(screen, labelWords) &&
			strings.Contains(screen, sessionKeys) &&
			!strings.Contains(screen, "Chorale needs at least")
	})
}

func TestWindowNarrowedWhileRunning(t *testing.T) {
	mt := termtest.StartModel(t, app.New(), termtest.Options{Width: 60, Height: 20})
	mt.WaitForText(emptyWords)

	mt.Resize(40, 20)
	mt.WaitFor("the too-small message", func(screen string) bool {
		return strings.Contains(screen, tooSmallWords) &&
			strings.Contains(screen, tooSmallKeys) &&
			!strings.Contains(screen, emptyWords)
	})
	assertViewFits(t, mt, 40, 20)
}

func joinWithSpaces(screen string) string {
	var lines []string
	for _, line := range strings.Split(screen, "\n") {
		if line = strings.TrimSpace(line); line != "" {
			lines = append(lines, line)
		}
	}
	return strings.Join(lines, " ")
}

func TestMessageComesFirstInAVeryShortWindow(t *testing.T) {
	mt := termtest.StartModel(t, app.New(), termtest.Options{Width: 20, Height: 2})
	mt.WaitFor("the whole message", func(screen string) bool {
		return strings.Contains(joinWithSpaces(screen), tooSmallWords)
	})
	mt.RequireGolden()
	assertViewFits(t, mt, 20, 2)
}

// requireScreen checks the screen's rows are exactly want, with every row
// after them blank.
func requireScreen(t *testing.T, lines []string, want ...string) {
	t.Helper()
	for i, row := range lines {
		wantRow := ""
		if i < len(want) {
			wantRow = want[i]
		}
		if strings.TrimRight(row, " ") != wantRow {
			t.Fatalf("row %d reads %q, want %q. The screen shows:\n%s", i+1, row, wantRow, strings.Join(lines, "\n"))
		}
	}
}

func startTooSmallWithPrompt(t *testing.T, width, height int, prompt string) *session {
	t.Helper()
	s := startPromptSession(t)
	if prompt != "" {
		s.typeText(prompt)
	}
	s.mt.Resize(width, height)
	return s
}

func TestThePromptIsKeptWhileTheWindowIsTooSmall(t *testing.T) {
	s := startPromptSession(t)
	s.typeText("half a thought")

	s.mt.Resize(40, 20)

	if screen := strings.Join(s.frame(), "\n"); !strings.Contains(screen, keptWords) {
		t.Errorf("the screen at 40 columns doesn't show %q:\n%s", keptWords, screen)
	}
	s.mt.Resize(60, 20)
	s.wantText("half a thought")
	s.wantBoxRows("half a thought")
	s.wantCursorColumn(3 + len("half a thought"))
}

func TestTheTooSmallMessageKeepsItsOrder(t *testing.T) {
	s := startTooSmallWithPrompt(t, 40, 20, "half a thought")
	want := make([]string, 20)
	want[0], want[1], want[19] = tooSmallWords, keptWords, tooSmallKeys
	requireScreen(t, s.frame(), want...)
}

func TestTheLaterPartsAreLeftOutFirst(t *testing.T) {
	tests := []struct {
		name          string
		width, height int
		prompt        string
		want          []string
	}{
		{"three rows at 40 columns", 40, 3, "half a thought", []string{tooSmallWords, keptWords, tooSmallKeys}},
		{"two rows at 40 columns", 40, 2, "half a thought", []string{tooSmallWords, keptWords}},
		{"one row at 40 columns", 40, 1, "half a thought", []string{tooSmallWords}},
		{"two rows, empty prompt", 40, 2, "", []string{tooSmallWords, tooSmallKeys}},
		{"one row, empty prompt", 40, 1, "", []string{tooSmallWords}},
		{"four rows at 20 columns", 20, 4, "half a thought", []string{"Chorale needs at", "least 60 by 20.", keptWords, tooSmallKeys}},
		{"three rows at 20 columns", 20, 3, "half a thought", []string{"Chorale needs at", "least 60 by 20.", keptWords}},
		{"two rows at 20 columns", 20, 2, "half a thought", []string{"Chorale needs at", "least 60 by 20."}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := startTooSmallWithPrompt(t, tt.width, tt.height, tt.prompt)

			requireScreen(t, s.frame(), tt.want...)
		})
	}
}

func TestAnEmptyPromptIsNotSaidToBeKept(t *testing.T) {
	s := startTooSmallWithPrompt(t, 40, 20, "")

	want := make([]string, 20)
	want[0], want[19] = tooSmallWords, tooSmallKeys
	requireScreen(t, s.frame(), want...)
}

func TestTheFirstCtrlCOnTheTooSmallScreenAsksInPlaceOfTheKeyLine(t *testing.T) {
	tests := []struct {
		name   string
		prompt string
		kept   bool
	}{
		{"empty prompt", "", false},
		{"prompt with text", "half a thought", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := startTooSmallWithPrompt(t, 40, 20, tt.prompt)
			s.frame()

			s.press(ctrlC())

			want := make([]string, 20)
			want[0], want[19] = tooSmallWords, askWords
			if tt.kept {
				want[1] = keptWords
			}
			requireScreen(t, s.frame(), want...)
			s.wantText(tt.prompt)

			s.press(named(tea.KeyLeft, 0))
			want[19] = tooSmallKeys
			requireScreen(t, s.frame(), want...)
		})
	}
}
