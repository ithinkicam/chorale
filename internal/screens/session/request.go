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

// requestRows draws the box of the oldest waiting request: its heading, title and options.
func requestRows(th theme.Theme, v View, width int) []string {
	if v.Request == nil {
		return nil
	}
	heading := "⚑ Claude asks permission"
	if v.Requests > 1 {
		heading += fmt.Sprintf(" · 1 of %d", v.Requests)
	}
	rows := []string{th.Title.Render(heading)}
	rows = append(rows, indented(transcript.Wrap(v.Request.Title, width-len(textIndent), v.Method))...)
	for i, option := range v.Request.Options {
		words := fmt.Sprintf("%d  %s (%s)", i+1, option.Name, optionKinds[option.Kind])
		rows = append(rows, indented(transcript.Wrap(words, width-len(textIndent), v.Method))...)
	}
	return rows
}
