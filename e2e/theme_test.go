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
