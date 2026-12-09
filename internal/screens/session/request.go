package session

import (
	"fmt"

	"github.com/ithinkicam/chorale/internal/theme"
	"github.com/ithinkicam/chorale/internal/transcript"
)

var optionKinds = map[string]string{
	"allow_once":    "allow once",
	"allow_always":  "allow always",
	"reject_once":   "deny once",
	"reject_always": "deny always",
}

// requestRows draws the box of the oldest waiting request: its heading, title and options. It
// also returns the row of the focused option when the box has focus, and -1 otherwise.
func requestRows(th theme.Theme, v View, width int) ([]string, int) {
	if v.Request == nil {
		return nil, -1
	}
	heading := "⚑ Claude asks permission"
	if v.Requests > 1 {
		heading += fmt.Sprintf(" · 1 of %d", v.Requests)
	}
	rows := []string{th.Title.Render(heading)}
	rows = append(rows, indented(titleRows(v.Request.Title, width, v.Method))...)
	if v.Request.TitleCut {
		rows = append(rows, indented(transcript.Wrap("Chorale received only part of this title.", width-len(textIndent), v.Method))...)
	}
	rows = append(rows, limitedRows(allContentRows(transcript.ToolCall{Content: v.Request.Content}, width, v.Method), false)...)
	focused := -1
	for i, option := range v.Request.Options {
		words := fmt.Sprintf("%d  %s (%s)", i+1, option.Name, optionKinds[option.Kind])
		optionRows := indented(transcript.Wrap(words, width-len(textIndent), v.Method))
		if v.BoxFocus && i == v.Option {
			focused = len(rows)
			optionRows[0] = th.Focus.Render("▶") + optionRows[0][1:]
		}
		rows = append(rows, optionRows...)
	}
	return rows, focused
}
