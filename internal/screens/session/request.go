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

// requestRows draws the box of the oldest waiting request: its heading, title and options, in at
// most budget rows where it can. It also returns the row of the focused option when the box has
// focus, and -1 otherwise.
func requestRows(th theme.Theme, v View, width, budget int) ([]string, int) {
	if v.Request == nil {
		return nil, -1
	}
	rows, blocks := requestParts(th, v, width)
	top, end := optionWindow(blocks, v.Option, budget-len(rows))
	if top > 0 {
		rows = append(rows, fmt.Sprintf("↑ %d more options", top))
	}
	focused := -1
	for i := top; i < end; i++ {
		if v.BoxFocus && i == v.Option {
			focused = len(rows)
		}
		rows = append(rows, blocks[i]...)
	}
	if end < len(blocks) {
		rows = append(rows, fmt.Sprintf("↓ %d more options", len(blocks)-end))
	}
	return rows, focused
}

// OptionsOnScreen says which options, from first to end, the box shows in a window of the given
// height with statusRows status rows.
func OptionsOnScreen(th theme.Theme, width, height, statusRows int, v View) (first, end int) {
	rows, blocks := requestParts(th, v, width)
	return optionWindow(blocks, v.Option, RequestBudget(height, statusRows)-len(rows))
}

// requestParts returns the rows above the options, and each option's rows.
func requestParts(th theme.Theme, v View, width int) ([]string, [][]string) {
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
	blocks := make([][]string, len(v.Request.Options))
	for i, option := range v.Request.Options {
		words := fmt.Sprintf("%d  %s (%s)", i+1, option.Name, optionKinds[option.Kind])
		blocks[i] = indented(transcript.Wrap(words, width-len(textIndent), v.Method))
		if v.BoxFocus && i == v.Option {
			blocks[i][0] = th.Focus.Render("▶") + blocks[i][0][1:]
		}
	}
	return rows, blocks
}

// optionWindow picks the options to show in room rows, the focused one among them: the first
// window that holds it, with a row for each of the "more options" lines it needs. When even the
// focused option alone doesn't fit, it is the window.
func optionWindow(blocks [][]string, focused, room int) (top, end int) {
	if len(blocks) == 0 {
		return 0, 0
	}
	focused = min(max(focused, 0), len(blocks)-1)
	for top := 0; top <= focused; top++ {
		used := 0
		if top > 0 {
			used++
		}
		end := top
		for end < len(blocks) {
			more := 0
			if end+1 < len(blocks) {
				more = 1
			}
			if used+len(blocks[end])+more > room {
				break
			}
			used += len(blocks[end])
			end++
		}
		if end > focused {
			return top, end
		}
	}
	return focused, focused + 1
}
