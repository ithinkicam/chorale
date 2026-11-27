// Package toosmall is the screen shown when the window is smaller than
// Chorale's minimum size.
package toosmall

import (
	"fmt"
	"strings"

	"charm.land/lipgloss/v2"

	"github.com/ithinkicam/chorale/internal/screens"
)

var keyStyle = lipgloss.NewStyle().Bold(true)

const (
	promptKept = "Your prompt is kept."
	quitKey    = "Ctrl-C quit"
)

// Message is what the screen says besides the size Chorale needs.
type Message struct {
	PromptKept bool
	AskToQuit  string
}

// Render draws the message for a window of the given size, saying the size
// Chorale needs. Parts that don't fit are left out, the later ones first.
func Render(width, height, minWidth, minHeight int, message Message) screens.Screen {
	size := wrap(fmt.Sprintf("Chorale needs at least %d by %d.", minWidth, minHeight), width)
	rows := make([]string, max(height, 1))
	copy(rows, size)
	used := len(size)

	if message.PromptKept {
		kept := wrap(promptKept, width)
		if used+len(kept) > len(rows) {
			return screens.Screen{Content: strings.Join(rows, "\n")}
		}
		copy(rows[used:], kept)
		used += len(kept)
	}

	key := wrap(quitKey, width)
	for i, line := range key {
		key[i] = strings.Replace(line, "Ctrl-C", keyStyle.Render("Ctrl-C"), 1)
	}
	if message.AskToQuit != "" {
		key = wrap(message.AskToQuit, width)
	}
	if used+len(key) <= len(rows) {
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
