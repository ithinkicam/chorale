package e2e

import (
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/termtest"
)

func TestAnUnknownTheme(t *testing.T) {
	term := termtest.Start(t, chorale, termtest.Options{Width: 60, Height: 20, Args: []string{"--theme", "sepia"}})

	if code := term.Wait(); code != 2 {
		t.Errorf("exit status %d, want 2", code)
	}
	got := string(term.Raw())
	for _, name := range []string{"terminal", "contrast"} {
		if !strings.Contains(got, name) {
			t.Errorf("the error %q doesn't name %q", got, name)
		}
	}
}

func TestTheContrastThemeUsesFixedColours(t *testing.T) {
	term := startSessionList(t, termtest.Options{Width: 60, Height: 20, Args: []string{"--theme", "contrast"}})

	var fixed int
	for _, code := range termtest.ColourCodes(term.Raw()) {
		if strings.Contains(code.Sequence, "38;2;") || strings.Contains(code.Sequence, "38:2:") {
			fixed++
		}
	}
	if fixed == 0 {
		t.Errorf("chorale sent no 24-bit text colours with --theme contrast")
	}
	cell := term.Screen().Cell(0, 0)
	if cell.Bg == nil {
		t.Errorf("the first cell has no background, want black")
	}
}

func TestColourOffWinsOverTheContrastTheme(t *testing.T) {
	term := startSessionList(t, termtest.Options{Width: 60, Height: 20, NoColor: true, Args: []string{"--theme", "contrast"}})

	if codes := termtest.ColourCodes(term.Raw()); len(codes) != 0 {
		t.Errorf("chorale sent %d colour codes with NO_COLOR=1 and --theme contrast, want 0; the first is %q", len(codes), codes[0].Sequence)
	}
}
