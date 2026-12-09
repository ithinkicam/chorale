package session

import (
	"fmt"
	"strings"

	"github.com/charmbracelet/x/ansi"

	"github.com/ithinkicam/chorale/internal/screens"
	"github.com/ithinkicam/chorale/internal/theme"
	"github.com/ithinkicam/chorale/internal/transcript"
)

// ReaderView is what the reader shows: tool call Number of Total, in full.
type ReaderView struct {
	Number, Total int
	Tool          transcript.ToolCall
	Method        ansi.Method
	// Scroll is how many rows of the body are scrolled off the top.
	Scroll int
	// Request, when set, is the waiting request the reader shows instead of Tool, with its options.
	Request *transcript.Request
}

// RenderReader draws a tool call's whole title and content over the full window, with the cursor on the first line.
func RenderReader(th theme.Theme, width, height int, v ReaderView) screens.Screen {
	status := toolStatus[v.Tool.Status]
	if v.Request != nil {
		v.Tool = transcript.ToolCall{Title: v.Request.Title, Content: v.Request.Content}
		status = "⚑ waiting"
	}
	rows := []string{th.Title.Render(fmt.Sprintf("Tool call %d of %d · %s", v.Number, v.Total, status))}
	rows = append(rows, transcript.Wrap(v.Tool.Title, width-len(textIndent), v.Method)...)
	rows = append(rows[:1], indented(rows[1:])...)
	rows = append(rows, allContentRows(v.Tool, width, v.Method)...)
	if v.Request != nil {
		for i, option := range v.Request.Options {
			words := fmt.Sprintf("%d  %s (%s)", i+1, option.Name, optionKinds[option.Kind])
			rows = append(rows, indented(transcript.Wrap(words, width-len(textIndent), v.Method))...)
		}
	}
	body := rows[1:]
	v.Scroll = min(max(v.Scroll, 0), max(len(body)-(height-1), 0))
	rows = append(rows[:1], body[v.Scroll:]...)
	for len(rows) < height {
		rows = append(rows, "")
	}
	return screens.Screen{Content: strings.Join(rows[:height], "\n")}
}

// ReaderPage is how many rows Page Up and Page Down move.
func ReaderPage(height int) int { return max(height-2, 1) }
