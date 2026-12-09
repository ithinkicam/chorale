// Package toosmall is the screen shown when the window is smaller than
// Chorale's minimum size.
package toosmall

import (
	"fmt"
	"strings"

	"charm.land/lipgloss/v2"

	"github.com/ithinkicam/chorale/internal/screens"
	"github.com/ithinkicam/chorale/internal/theme"
)

const (
	promptKept = "Your prompt is kept."
	quitKey    = "Ctrl-C quit"
)

// Message is what the screen says besides the size Chorale needs.
type Message struct {
	PromptKept bool
	AskToQuit  string
}

// Render draws the message, in the theme, for a window of the given size, saying the size
// Chorale needs. Parts that don't fit are left out, the later ones first,
// except that a pending quit's warning takes room before the kept line.
func Render(th theme.Theme, width, height, minWidth, minHeight int, message Message) screens.Screen {
	size := wrap(fmt.Sprintf("Chorale needs at least %d by %d.", minWidth, minHeight), width)
	rows := make([]string, max(height, 1))
	copy(rows, size)
	used := len(size)

	key := wrap(quitKey, width)
	for i, line := range key {
		key[i] = strings.Replace(line, "Ctrl-C", th.Text.Bold(true).Render("Ctrl-C"), 1)
	}
	pending := message.AskToQuit != ""
	if pending {
		key = wrap(message.AskToQuit, width)
	}
	keyFits := used+len(key) <= len(rows)

	keptShown := true
	if message.PromptKept {
		kept := wrap(promptKept, width)
		room := len(rows) - used
		if pending && keyFits {
			room -= len(key)
		}
		if len(kept) <= room {
			copy(rows[used:], kept)
			used += len(kept)
		} else {
			keptShown = false
		}
	}

	if (keptShown || pending) && used+len(key) <= len(rows) {
		copy(rows[len(rows)-len(key):], key)
	}
	return screens.Screen{Content: strings.Join(rows, "\n")}
}

func wrap(text string, width int) []string {
	lines := strings.Split(lipgloss.NewStyle().Width(width).Render(text), "\n")
	for i, line := range lines {
		lines[i] = strings.TrimRight(line, " ")
	}
	return lines
}
