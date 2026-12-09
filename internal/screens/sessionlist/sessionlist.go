// Package sessionlist is the screen that lists sessions.
package sessionlist

import (
	"strconv"
	"strings"

	"github.com/ithinkicam/chorale/internal/screens"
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
	indent      = 2
	label       = "▸ Prompt"
)

// Row is one text row of the prompt box, split around the part that is selected.
type Row struct {
	Before, Selected, After string
}

// Prompt is what the prompt box shows: the text rows in view, which row and
// column the cursor is in, how many rows are out of sight above and below,
// the message on the status row, and what Ctrl-C does next.
type Prompt struct {
	Rows      []Row
	CursorRow int
	CursorCol int
	Above     int
	Below     int
	Status    string
	CtrlC     string
}

// Render draws the session list with its message, in the theme, for a window of the given height,
// which must be at least 20 rows, with the prompt box above the key line.
func Render(th theme.Theme, height int, message string, prompt Prompt) screens.Screen {
	statusRow := height - 2
	textTop := statusRow - len(prompt.Rows)
	strong := th.Text.Bold(true)
	rows := make([]string, height)
	rows[0] = th.Title.Render(Title)
	rows[emptyRow] = strings.Repeat(" ", emptyColumn) + message
	rows[textTop-1] = strong.Render(label) + counts(prompt.Above, prompt.Below)
	for i, row := range prompt.Rows {
		rows[textTop+i] = strings.Repeat(" ", indent) + row.Before + marked(th, row.Selected) + row.After
	}
	if prompt.Status != "" {
		rows[statusRow] = strings.Repeat(" ", indent) + prompt.Status
	}
	rows[height-1] = strong.Render("Enter") + " send · " + strong.Render("Ctrl-C") + " " + prompt.CtrlC
	return screens.Screen{
		Content: strings.Join(rows, "\n"),
		CursorX: indent + prompt.CursorCol,
		CursorY: textTop + prompt.CursorRow,
	}
}

func marked(th theme.Theme, text string) string {
	if text == "" {
		return ""
	}
	return th.Selection.Render(text)
}

func counts(above, below int) string {
	var out string
	if above > 0 {
		out += " · " + lines(above) + " above"
	}
	if below > 0 {
		out += " · " + lines(below) + " below"
	}
	return out
}

func lines(n int) string {
	if n == 1 {
		return "1 line"
	}
	return strconv.Itoa(n) + " lines"
}
