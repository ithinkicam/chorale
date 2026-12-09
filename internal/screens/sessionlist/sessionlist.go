// Package sessionlist is the screen that lists sessions.
package sessionlist

import (
	"strings"

	"github.com/ithinkicam/chorale/internal/screens"
	"github.com/ithinkicam/chorale/internal/screens/promptbox"
	"github.com/ithinkicam/chorale/internal/theme"
)

// Title and Empty are the words on the empty session list.
const (
	Title = "♪ chorale"
	Empty = "No sessions yet."
)

const (
	emptyRow    = 2
	emptyColumn = 2
)

// Render draws the session list with its message, in the theme, for a window of the given size,
// which must be at least 60 columns and 20 rows, with the prompt box at the bottom.
func Render(th theme.Theme, width, height int, message string, prompt promptbox.Prompt) screens.Screen {
	box, cursorX, cursorY := promptbox.Render(th, width, prompt)
	top := height - len(box)
	rows := make([]string, height)
	rows[0] = th.Title.Render(Title)
	rows[emptyRow] = strings.Repeat(" ", emptyColumn) + message
	copy(rows[top:], box)
	return screens.Screen{
		Content: strings.Join(rows, "\n"),
		CursorX: cursorX,
		CursorY: top + cursorY,
	}
}
