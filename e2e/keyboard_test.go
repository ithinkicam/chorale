package e2e

import (
	"bytes"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/termtest"
)

const kittyDisambiguate = 1

var kittyPush = regexp.MustCompile(`\x1b\[>([0-9]*)u`)

// disambiguationRequestedOnStarting reports whether raw pushes the Kitty
// keyboard flag for key disambiguation before the first frame of the
// prompt box.
func disambiguationRequestedOnStarting(t *testing.T, raw []byte) bool {
	t.Helper()
	frame := bytes.Index(raw, []byte(labelWords))
	if frame < 0 {
		return false
	}
	for _, m := range kittyPush.FindAllSubmatch(raw[:frame], -1) {
		if len(m[1]) == 0 {
			continue // an empty push sets no flags
		}
		flags, err := strconv.Atoi(string(m[1]))
		if err != nil {
			t.Fatalf("Kitty keyboard push %q has flags %q that aren't a number", m[0], m[1])
		}
		if flags&kittyDisambiguate != 0 {
			return true
		}
	}
	return false
}

func TestKeyboardEnhancementsRequestedAndReleased(t *testing.T) {
	term := startSessionList(t, termtest.Options{Width: 60, Height: 20})

	if !disambiguationRequestedOnStarting(t, term.Raw()) {
		t.Errorf("on starting, chorale didn't ask for Kitty key disambiguation; it wrote %q", term.Raw())
	}
	term.WaitQuiet(termtest.IdleSettle)
	if flags := term.Screen().KittyFlags(); flags&kittyDisambiguate == 0 {
		t.Errorf("Kitty key disambiguation is off while chorale runs, with Kitty flags %d; it wrote %q", flags, term.Raw())
	}
	term.Send(ctrlCTwice)
	if code := term.Wait(); code != 0 {
		t.Errorf("exit status %d, want 0", code)
	}
	if term.Screen().ModeOn(termtest.ModeKeyboardEnhancements) {
		t.Errorf("keyboard enhancements are still on after chorale exited")
	}
}

func TestDisambiguationRequestedOnStartingReportsAMissingRequest(t *testing.T) {
	tests := []struct {
		name string
		raw  string
	}{
		{"no request", "\x1b[?1049h\x1b[?2004h\x1b[H\x1b[2J\x1b[1m▸ Prompt\x1b[m"},
		{"a pop only", "\x1b[<1u\x1b[1m▸ Prompt\x1b[m"},
		{"a push without disambiguation", "\x1b[>8u\x1b[1m▸ Prompt\x1b[m"},
		{"a request after the first frame", "\x1b[1m▸ Prompt\x1b[m\x1b[>1u"},
		{"no first frame", "\x1b[>1u"},
		{"an empty push", "\x1b[>u\x1b[1m▸ Prompt\x1b[m"},
	}
	for _, tt := range tests {
		if disambiguationRequestedOnStarting(t, []byte(tt.raw)) {
			t.Errorf("%s: %q reported as requesting disambiguation on starting, want missing", tt.name, tt.raw)
		}
	}
	for _, raw := range []string{
		"\x1b[?1049h\x1b[>1u\x1b[?u\x1b[1m▸ Prompt\x1b[m",
		"\x1b[>3u\x1b[1m▸ Prompt\x1b[m",
	} {
		if !disambiguationRequestedOnStarting(t, []byte(raw)) {
			t.Errorf("%q reported as missing the request, want it found", raw)
		}
	}
}

const (
	kittyShiftEnter = "\x1b[13;2u"
	leftKey         = "\x1b[D"
	deleteKey       = "\x1b[3~"
)

func TestShiftEnterInTheKittyKeyboardForm(t *testing.T) {
	term := startSessionList(t, termtest.Options{Width: 60, Height: 20})
	term.Send("a")
	waitForPrompt(t, term, "a")
	term.WaitQuiet(termtest.IdleSettle)
	before := len(term.Raw())

	term.Send(kittyShiftEnter)

	waitForPrompt(t, term, "a\n")
	term.WaitQuiet(termtest.IdleSettle)
	if strings.Contains(term.Screen().Text(), noAgentWords) {
		t.Errorf("Shift-Enter sent the prompt; the screen shows:\n%s", term.Screen().Text())
	}
	if written := term.Raw()[before:]; strings.Contains(string(written), noAgentWords) {
		t.Errorf("Shift-Enter sent the prompt; chorale wrote %q", written)
	}
	term.Send("b")
	waitForPrompt(t, term, "a\nb")
}

func TestDeleteSequenceRemovesTheCharacterAfterTheInsertionPoint(t *testing.T) {
	term := startSessionList(t, termtest.Options{Width: 60, Height: 20})
	term.Send("abc")
	waitForPrompt(t, term, "abc")
	term.Send(leftKey + leftKey)
	labelX, labelY := find(t, term.Screen().Lines(), labelWords)
	term.WaitForCondition("the cursor to sit after \"a\"", func() bool {
		x, y, _ := term.Screen().Cursor()
		return x == labelX+2+1 && y == labelY+1
	})

	term.Send(deleteKey)

	waitForPrompt(t, term, "ac")
	term.WaitQuiet(termtest.IdleSettle)
	if x, y, _ := term.Screen().Cursor(); x != labelX+2+1 || y != labelY+1 {
		t.Errorf("cursor at column %d, row %d; want column %d, row %d, after %q",
			x+1, y+1, labelX+4, labelY+2, "a")
	}
}

func TestEnterAsACarriageReturnSendsThePrompt(t *testing.T) {
	folder, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	env := newServiceEnv(t)
	env.TrustFolders(t, folder)
	env.StartService(t)
	term := termtest.Start(t, chorale, termtest.Options{Width: 60, Height: 20, Env: []string{"HOME=" + env.Home}})
	term.WaitForText("No sessions yet.")
	term.WaitQuiet(termtest.IdleSettle)
	term.Send(selectedPrompt)
	waitForPrompt(t, term, selectedPrompt)
	term.WaitQuiet(termtest.IdleSettle)

	term.Send("\r")

	term.WaitForCondition("the transcript to hold the prompt under \"you\"", func() bool {
		lines := term.Screen().Lines()
		for i, line := range lines[:len(lines)-1] {
			if strings.TrimSpace(line) == "you" && strings.Contains(lines[i+1], selectedPrompt) {
				return true
			}
		}
		return false
	})
}
