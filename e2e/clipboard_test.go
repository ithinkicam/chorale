package e2e

import (
	"encoding/base64"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/termtest"
)

const (
	ctrlCKey     = "\x03"
	ctrlXKey     = "\x18"
	ctrlZKey     = "\x1a"
	labelWords   = "▸ Prompt"
	noAgentWords = "No agent is connected yet."
)

var osc52 = regexp.MustCompile(`\x1b\]52;c;([A-Za-z0-9+/=]*)(?:\x07|\x1b\\)`)

// clipboardWrites returns the text of every OSC 52 clipboard write in raw.
func clipboardWrites(t *testing.T, raw []byte) []string {
	t.Helper()
	var out []string
	for _, m := range osc52.FindAllSubmatch(raw, -1) {
		text, err := base64.StdEncoding.DecodeString(string(m[1]))
		if err != nil {
			t.Fatalf("OSC 52 payload %q isn't base64: %v", m[1], err)
		}
		out = append(out, string(text))
	}
	return out
}

// promptText returns the prompt as the screen shows it: the prompt box's
// text rows, without their indent, joined by new lines. Trailing spaces on a
// row can't be seen, so they are left out.
func promptText(screen *termtest.Screen) (string, bool) {
	lines := screen.Lines()
	_, height := screen.Size()
	statusRow := height - 2
	for y, line := range lines {
		if !strings.HasPrefix(line, labelWords) {
			continue
		}
		var rows []string
		for _, row := range lines[y+1 : statusRow] {
			rows = append(rows, strings.TrimPrefix(row, "  "))
		}
		return strings.Join(rows, "\n"), true
	}
	return "", false
}

func waitForPrompt(t *testing.T, term *termtest.Term, want string) {
	t.Helper()
	term.WaitForCondition("the prompt to be "+strconv.Quote(want), func() bool {
		got, ok := promptText(term.Screen())
		return ok && got == want
	})
}

// sendAndRecord sends keys and returns the bytes written from then on, once
// text shows and the program has gone quiet.
func sendAndRecord(t *testing.T, term *termtest.Term, keys, text string) []byte {
	t.Helper()
	before := len(term.Raw())
	term.Send(keys)
	term.WaitForText(text)
	term.WaitQuiet(termtest.IdleSettle)
	return term.Raw()[before:]
}

func wantTestsSelected(t *testing.T, term *termtest.Term) {
	t.Helper()
	screen := term.Screen()
	x, y := find(t, screen.Lines(), selectedPrompt)
	for i := range len(selectedPrompt) {
		cell := screen.Cell(x+i, y)
		if selected := i >= len("run the "); cell.Inverse != selected {
			t.Errorf("%q at column %d has inverse video %v, want %v", cell.Text, x+i+1, cell.Inverse, selected)
		}
	}
	if cell := screen.Cell(x+len(selectedPrompt), y); cell.Inverse {
		t.Errorf("the cell after %q is in inverse video", selectedPrompt)
	}
}

func requireRunning(t *testing.T, term *termtest.Term) {
	t.Helper()
	if !term.Screen().ModeOn(termtest.ModeAltScreen) {
		t.Fatalf("chorale has left the alternate screen, so it has ended. The screen shows:\n%s", term.Screen().Text())
	}
}

// pressClipboardKey sends key and returns the bytes written from then on,
// once a clipboard write and status show and the program has gone quiet. It
// fails the test if status is gone once the program is quiet.
func pressClipboardKey(t *testing.T, term *termtest.Term, key, status string) []byte {
	t.Helper()
	before := len(term.Raw())
	term.Send(key)
	term.WaitForCondition("an OSC 52 clipboard write", func() bool {
		return osc52.Match(term.Raw()[before:])
	})
	term.WaitForText(status)
	term.WaitQuiet(termtest.IdleSettle)
	if !strings.Contains(term.Screen().Text(), status) {
		t.Errorf("the screen no longer shows %q once chorale is quiet:\n%s", status, term.Screen().Text())
	}
	return term.Raw()[before:]
}

func wantClipboard(t *testing.T, written []byte, want string) {
	t.Helper()
	writes := clipboardWrites(t, written)
	if len(writes) != 1 || writes[0] != want {
		t.Errorf("chorale set the clipboard to %q, want one write of %q", writes, want)
	}
}

func TestCopyingASelection(t *testing.T) {
	term, _ := selectTests(t, termtest.Options{Width: 60, Height: 20})

	written := pressClipboardKey(t, term, ctrlCKey, "Copied.")

	wantClipboard(t, written, "tests")
	waitForPrompt(t, term, selectedPrompt)
	wantTestsSelected(t, term)
	requireRunning(t, term)
}

func TestCuttingASelection(t *testing.T) {
	term, _ := selectTests(t, termtest.Options{Width: 60, Height: 20})

	written := pressClipboardKey(t, term, ctrlXKey, "Cut.")

	wantClipboard(t, written, "tests")
	waitForPrompt(t, term, "run the")
	labelX, labelY := find(t, term.Screen().Lines(), labelWords)
	if x, y, _ := term.Screen().Cursor(); x != labelX+2+len("run the ") || y != labelY+1 {
		t.Errorf("cursor at column %d, row %d; want column %d, row %d, after %q",
			x+1, y+1, labelX+3+len("run the "), labelY+2, "run the ")
	}
	term.Send(ctrlZKey)
	waitForPrompt(t, term, selectedPrompt)
}

func TestPastingSeveralLines(t *testing.T) {
	term := startSessionList(t, termtest.Options{Width: 60, Height: 20})
	before := len(term.Raw())

	term.Send(pasteStart + "first\r\nsecond\nthird" + pasteEnd)

	waitForPrompt(t, term, "first\nsecond\nthird")
	term.WaitQuiet(termtest.IdleSettle)
	if written := term.Raw()[before:]; strings.Contains(string(written), noAgentWords) {
		t.Errorf("the paste sent the prompt; chorale wrote %q", written)
	}
	if strings.Contains(term.Screen().Text(), noAgentWords) {
		t.Errorf("the paste sent the prompt; the screen shows %q", noAgentWords)
	}
	term.Send(ctrlZKey)
	waitForPrompt(t, term, "")
}

func TestEscapeSequencesInAPasteAreRemoved(t *testing.T) {
	term := startSessionList(t, termtest.Options{Width: 60, Height: 20})

	written := sendAndRecord(t, term, pasteStart+"safe\x1b[31mtext"+pasteEnd, "safetext")

	waitForPrompt(t, term, "safetext")
	if strings.Contains(string(written), "31m") {
		t.Errorf("chorale wrote %q, which holds part of the pasted escape sequence", written)
	}
	for _, sequence := range colourSetters(written) {
		t.Errorf("chorale wrote %q after the paste, which sets a colour", sequence)
	}
}

func TestPastingOverASelection(t *testing.T) {
	term, _ := selectTests(t, termtest.Options{Width: 60, Height: 20})

	term.Send(pasteStart + "build" + pasteEnd)
	waitForPrompt(t, term, "run the build")

	term.Send(ctrlZKey)
	waitForPrompt(t, term, selectedPrompt)
	term.WaitForText("5 characters selected")
	term.WaitQuiet(termtest.IdleSettle)
	wantTestsSelected(t, term)
}
