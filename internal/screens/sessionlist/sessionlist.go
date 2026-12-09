// Package sessionlist is the screen that lists sessions.
package sessionlist

import (
	"strconv"
	"strings"

	"charm.land/lipgloss/v2"
	"github.com/charmbracelet/x/ansi"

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
func Render(th theme.Theme, width, height int, message string, prompt Prompt) screens.Screen {
	status := StatusRows(prompt.Status, width)
	statusTop := height - 1 - len(status)
	textTop := statusTop - len(prompt.Rows)
	strong := th.Text.Bold(true)
	rows := make([]string, height)
	rows[0] = th.Title.Render(Title)
	rows[emptyRow] = strings.Repeat(" ", emptyColumn) + message
	rows[textTop-1] = strong.Render(label) + counts(prompt.Above, prompt.Below)
	for i, row := range prompt.Rows {
		rows[textTop+i] = strings.Repeat(" ", indent) + row.Before + marked(th, row.Selected) + row.After
	}
	for i, row := range status {
		rows[statusTop+i] = strings.Repeat(" ", indent) + row
	}
	rows[height-1] = strong.Render("Enter") + " send · " + strong.Render("Ctrl-C") + " " + prompt.CtrlC
	return screens.Screen{
		Content: strings.Join(rows, "\n"),
		CursorX: indent + prompt.CursorCol,
		CursorY: textTop + prompt.CursorRow,
	}
}

// MaxStatusRows is the most rows a status message takes.
const MaxStatusRows = 3

// StatusRows wraps a status message to the rows it takes at the window's width, at least one.
// A message that needs more than MaxStatusRows is cut, with "…" ending the last.
func StatusRows(text string, width int) []string {
	if text == "" {
		return []string{""}
	}
	rows := strings.Split(lipgloss.NewStyle().Width(max(width-indent, 1)).Render(text), "\n")
	for i, row := range rows {
		rows[i] = strings.TrimRight(row, " ")
	}
	if len(rows) > MaxStatusRows {
		rows = rows[:MaxStatusRows]
		rows[MaxStatusRows-1] = ansi.Truncate(rows[MaxStatusRows-1], max(width-indent-1, 1), "") + "…"
	}
	return rows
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
