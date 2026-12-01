package e2e

import (
	"image/color"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/charmbracelet/x/ansi"

	"github.com/ithinkicam/chorale/internal/termtest"
)

const (
	shiftLeftKey   = "\x1b[1;2D"
	pasteStart     = "\x1b[200~"
	pasteEnd       = "\x1b[201~"
	selectedPrompt = "run the tests"
)

// selectTests types the prompt and selects its last word, "tests", with
// Shift-Left, as a person would.
func selectTests(t *testing.T, opts termtest.Options) *termtest.Term {
	t.Helper()
	term := startSessionList(t, opts)
	term.Send(selectedPrompt)
	term.WaitForText(selectedPrompt)
	term.Send(strings.Repeat(shiftLeftKey, 5))
	term.WaitForText("Enter send · Ctrl-C copy")
	term.WaitQuiet(200 * time.Millisecond)
	return term
}

func TestSelectionWithColourOn(t *testing.T) {
	term := selectTests(t, termtest.Options{Width: 60, Height: 20})
	screen := term.Screen()

	x, y := find(t, screen.Lines(), selectedPrompt)
	for i, r := range selectedPrompt {
		cell := screen.Cell(x+i, y)
		selected := i >= len("run the ")
		if cell.Text != string(r) {
			t.Fatalf("column %d shows %q, want %q", x+i+1, cell.Text, string(r))
		}
		if cell.Inverse != selected {
			t.Errorf("%q at column %d has inverse video %v, want %v", cell.Text, x+i+1, cell.Inverse, selected)
		}
		accent := cell.Fg != nil && sameColour(cell.Fg, ansi.Blue)
		if accent != selected {
			t.Errorf("%q at column %d has the accent colour %v, want %v", cell.Text, x+i+1, accent, selected)
		}
	}
	if !strings.Contains(screen.Text(), "5 characters selected") {
		t.Errorf("the screen doesn't show %q:\n%s", "5 characters selected", screen.Text())
	}
}

func TestSelectionWithColourOff(t *testing.T) {
	term := selectTests(t, termtest.Options{Width: 60, Height: 20, NoColor: true})
	screen := term.Screen()

	x, y := find(t, screen.Lines(), selectedPrompt)
	for i, r := range selectedPrompt {
		cell := screen.Cell(x+i, y)
		selected := i >= len("run the ")
		if cell.Text != string(r) {
			t.Fatalf("column %d shows %q, want %q", x+i+1, cell.Text, string(r))
		}
		if cell.Inverse != selected {
			t.Errorf("%q at column %d has inverse video %v, want %v", cell.Text, x+i+1, cell.Inverse, selected)
		}
	}
	if !strings.Contains(screen.Text(), "5 characters selected") {
		t.Errorf("the screen doesn't show %q:\n%s", "5 characters selected", screen.Text())
	}
	if codes := termtest.ColourCodes(term.Raw()); len(codes) != 0 {
		t.Errorf("chorale sent %d colour codes with NO_COLOR=1, want 0; the first is %q", len(codes), codes[0].Sequence)
	}
}

func TestLongPromptWithColourOff(t *testing.T) {
	term := startSessionList(t, termtest.Options{Width: 60, Height: 20, NoColor: true})
	var lines []string
	for i := 1; i <= 20; i++ {
		lines = append(lines, "line "+strconv.Itoa(i))
	}

	term.Send(pasteStart + strings.Join(lines, "\n") + pasteEnd)
	term.WaitForText("line 20")
	term.WaitQuiet(200 * time.Millisecond)

	if !strings.Contains(term.Screen().Text(), "12 lines above") {
		t.Errorf("the screen doesn't show %q:\n%s", "12 lines above", term.Screen().Text())
	}
	if codes := termtest.ColourCodes(term.Raw()); len(codes) != 0 {
		t.Errorf("chorale sent %d colour codes with NO_COLOR=1, want 0; the first is %q", len(codes), codes[0].Sequence)
	}
}

func sameColour(a, b color.Color) bool {
	ar, ag, ab, aa := a.RGBA()
	br, bg, bb, ba := b.RGBA()
	return ar == br && ag == bg && ab == bb && aa == ba
}
