package e2e

import (
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/termtest"
)

const (
	shiftLeftKey   = "\x1b[1;2D"
	pasteStart     = "\x1b[200~"
	pasteEnd       = "\x1b[201~"
	selectedPrompt = "run the tests"
)

// selectTests types the prompt and selects its last word, "tests", with
// Shift-Left, as a person would. It returns the bytes written from the first
// Shift-Left on.
func selectTests(t *testing.T, opts termtest.Options) (*termtest.Term, []byte) {
	t.Helper()
	term := startSessionList(t, opts)
	term.Send(selectedPrompt)
	term.WaitForText(selectedPrompt)
	term.WaitQuiet(200 * time.Millisecond)
	before := len(term.Raw())
	term.Send(strings.Repeat(shiftLeftKey, 5))
	term.WaitForText("5 characters selected")
	term.WaitQuiet(termtest.IdleSettle)
	return term, term.Raw()[before:]
}

func TestSelectionWithColourOn(t *testing.T) {
	term, selecting := selectTests(t, termtest.Options{Width: 60, Height: 20})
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
		if cell.Fg != nil || cell.Bg != nil {
			t.Errorf("%q at column %d has foreground %v and background %v, want neither", cell.Text, x+i+1, cell.Fg, cell.Bg)
		}
	}
	if !strings.Contains(screen.Text(), "5 characters selected") {
		t.Errorf("the screen doesn't show %q:\n%s", "5 characters selected", screen.Text())
	}
	if len(selecting) == 0 {
		t.Fatal("chorale wrote nothing while the selection was made")
	}
	for _, sequence := range colourSetters(selecting) {
		t.Errorf("chorale sent %q while the selection was made, which sets a colour, want only resets", sequence)
	}
}

var sgrSequence = regexp.MustCompile(`\x1b\[([0-9;:]*)m`)

// colourSetters returns every Select Graphic Rendition sequence in raw that
// sets a foreground, background or underline colour. Sequences that only
// reset a colour to the default are left out.
func colourSetters(raw []byte) []string {
	var out []string
	for _, m := range sgrSequence.FindAllSubmatch(raw, -1) {
		if setsColour(string(m[1])) {
			out = append(out, string(m[0]))
		}
	}
	return out
}

func setsColour(params string) bool {
	fields := strings.Split(params, ";")
	for i := 0; i < len(fields); i++ {
		head, _, hasSub := strings.Cut(fields[i], ":")
		n, err := strconv.Atoi(head)
		if err != nil {
			continue
		}
		switch {
		case n == 38 || n == 48 || n == 58:
			if hasSub {
				return true
			}
			if i+1 < len(fields) && (fields[i+1] == "5" || fields[i+1] == "2") {
				return true
			}
		case n >= 30 && n <= 37, n >= 40 && n <= 47, n >= 90 && n <= 97, n >= 100 && n <= 107:
			return true
		}
	}
	return false
}

func TestSelectionWithColourOff(t *testing.T) {
	term, _ := selectTests(t, termtest.Options{Width: 60, Height: 20, NoColor: true})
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
