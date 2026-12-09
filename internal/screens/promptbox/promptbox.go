// Package promptbox draws the prompt box that sits at the bottom of the screens.
package promptbox

import (
	"strconv"
	"strings"

	"charm.land/lipgloss/v2"

	"github.com/ithinkicam/chorale/internal/theme"
)

const (
	// Indent is how far the box's text and status rows are indented.
	Indent = 2
	label  = "▸ Prompt"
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
	// Unfocused says the permission box has focus instead, so the label has no marker.
	Unfocused bool
}

// Render returns the rows of the box, from its label to its key row, and where in them the cursor is.
func Render(th theme.Theme, width int, prompt Prompt) (rows []string, cursorX, cursorY int) {
	strong := th.Text.Bold(true)
	words := label
	if prompt.Unfocused {
		words = "  " + strings.TrimPrefix(label, "▸ ")
	}
	rows = append(rows, strong.Render(words)+counts(prompt.Above, prompt.Below))
	for _, row := range prompt.Rows {
		rows = append(rows, strings.Repeat(" ", Indent)+row.Before+marked(th, row.Selected)+row.After)
	}
	for _, row := range StatusRows(prompt.Status, width) {
		rows = append(rows, strings.Repeat(" ", Indent)+row)
	}
	rows = append(rows, strong.Render("Enter")+" send · "+strong.Render("Ctrl-C")+" "+prompt.CtrlC)
	return rows, Indent + prompt.CursorCol, 1 + prompt.CursorRow
}

// StatusRows wraps a status message to the rows it takes at the window's width, at least one.
func StatusRows(text string, width int) []string {
	if text == "" {
		return []string{""}
	}
	rows := strings.Split(lipgloss.NewStyle().Width(max(width-Indent, 1)).Render(text), "\n")
	for i, row := range rows {
		rows[i] = strings.TrimRight(row, " ")
	}
	return rows
}

// LimitStatus cuts a status message, ending it with "…", so that it wraps to at most rows rows.
func LimitStatus(text string, width, rows int) string {
	if len(StatusRows(text, width)) <= rows {
		return text
	}
	chars := []rune(text)
	for n := len(chars); n > 0; n-- {
		cut := strings.TrimRight(string(chars[:n]), " ") + "…"
		if len(StatusRows(cut, width)) <= rows {
			return cut
		}
	}
	return "…"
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
