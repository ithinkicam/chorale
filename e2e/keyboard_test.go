package e2e

import (
	"bytes"
	"regexp"
	"strconv"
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
	}
	for _, tt := range tests {
		if disambiguationRequestedOnStarting(t, []byte(tt.raw)) {
			t.Errorf("%s: %q reported as requesting disambiguation on starting, want missing", tt.name, tt.raw)
		}
	}
	if raw := "\x1b[?1049h\x1b[>1u\x1b[?u\x1b[1m▸ Prompt\x1b[m"; !disambiguationRequestedOnStarting(t, []byte(raw)) {
		t.Errorf("%q reported as missing the request, want it found", raw)
	}
}
