// Package session is the screen that shows one session's transcript above the prompt box.
package session

import (
	"fmt"
	"strings"

	"github.com/charmbracelet/x/ansi"

	"github.com/ithinkicam/chorale/internal/content"
	"github.com/ithinkicam/chorale/internal/linediff"
	"github.com/ithinkicam/chorale/internal/screens"
	"github.com/ithinkicam/chorale/internal/screens/promptbox"
	"github.com/ithinkicam/chorale/internal/theme"
	"github.com/ithinkicam/chorale/internal/transcript"
)

const (
	headerRows = 3
	textIndent = "  "
	rule       = "─"
)

// View is what the screen shows.
type View struct {
	Name string
	Path string
	// Elsewhere says the session runs in a folder other than the one Chorale started in.
	Elsewhere  bool
	State      string
	Transcript *transcript.Transcript
	Method     ansi.Method
	Prompt     promptbox.Prompt
	// Scrolled says the transcript is held back, with ScrollTop as the first row shown.
	Scrolled  bool
	ScrollTop int
	// Request is the oldest waiting permission request, and Requests how many wait.
	Request  *transcript.Request
	Requests int
	// BoxFocus says the request's box has focus, with Option as its focused option.
	BoxFocus bool
	Option   int
	// KeyLine names the keys for the moment, on the row above the prompt box.
	KeyLine string
}

// Render draws the session for a window of the given size, with the prompt box at the bottom.
func Render(th theme.Theme, width, height int, v View) screens.Screen {
	box, cursorX, cursorY := promptbox.Render(th, width, v.Prompt)
	ruleRow := strings.Repeat(rule, width)
	rows := []string{
		th.Title.Render(v.Name),
		th.Muted.Render(pathRow(v.Path, v.Elsewhere, width)),
		v.State,
		ruleRow,
	}
	asking, focused := requestRows(th, v, width, RequestBudget(height, len(promptbox.StatusRows(v.Prompt.Status, width))))
	room := max(height-len(rows)-len(box)-len(asking)-2, 0)
	all := transcriptRows(th, v, width)
	shown, below := window(all, room, v)
	rows = append(rows, shown...)
	for len(rows) < height-len(box)-len(asking)-2 {
		rows = append(rows, "")
	}
	askingTop := len(rows)
	rows = append(rows, asking...)
	if below > 0 {
		ruleRow = ansi.Truncate(fmt.Sprintf("%s %s ", belowWords(below), strings.Repeat(rule, width)), width, "")
	}
	rows = append(rows, ruleRow, th.Muted.Render(ansi.Truncate(v.KeyLine, width, "")))
	top := len(rows)
	rows = append(rows, box...)
	if focused >= 0 {
		cursorX, cursorY = 0, askingTop+focused-top
	}
	return screens.Screen{
		Content: strings.Join(rows, "\n"),
		CursorX: cursorX,
		CursorY: top + cursorY,
	}
}

func pathRow(path string, elsewhere bool, width int) string {
	lead := "claude · "
	if elsewhere {
		lead += "another folder · "
	}
	room := width - ansi.StringWidth(lead)
	if excess := ansi.StringWidth(path) - room; excess > 0 {
		path = ansi.TruncateLeft(path, excess+1, "…")
	}
	return lead + path
}

func tail(rows []string, n int) []string {
	if len(rows) > n {
		return rows[len(rows)-n:]
	}
	return rows
}

func transcriptRows(th theme.Theme, v View, width int) []string {
	var rows []string
	v.Transcript.NoteLayout()
	for _, e := range v.Transcript.Entries() {
		rows = append(rows, e.Rows(width, v.Method, func() []string { return entryRows(th, e, width, v.Method) })...)
	}
	return rows
}

func entryRows(th theme.Theme, e *transcript.Entry, width int, method ansi.Method) []string {
	var label string
	switch e.Kind {
	case transcript.PromptEntry:
		words := "you"
		if e.Prompt == transcript.Queued {
			words += " · queued"
		}
		if e.Prompt == transcript.NotKnown {
			words += " · not known if sent"
		}
		label = th.User.Bold(true).Render(words)
	case transcript.ReplyEntry:
		label = th.Agent.Bold(true).Render("claude")
	case transcript.ToolCallEntry:
		return toolRows(e, width, method)
	case transcript.PlanEntry:
		return planRows(e, width, method)
	case transcript.NoteEntry:
		return indented(transcript.Wrap(e.Text(), width-len(textIndent), method))
	default:
		return nil
	}
	rows := []string{label}
	for _, row := range transcript.Wrap(e.Text(), width-len(textIndent), method) {
		rows = append(rows, textIndent+row)
	}
	return rows
}

const maxTitleRows = 3

var toolStatus = map[string]string{
	"pending":     "○ pending",
	"in progress": "▸ running",
	"completed":   "✓ done",
	"failed":      "✗ failed",
}

func toolRows(e *transcript.Entry, width int, method ansi.Method) []string {
	words := toolStatus[e.Tool.Status]
	if kind := kindWords(e.Tool.Kind); kind != "" && !strings.EqualFold(firstWord(e.Tool.Title), kind) {
		words += " " + kind
	}
	text := strings.TrimRight(words+" "+e.Tool.Title, " ")
	return append(indented(titleRows(text, width, method)), contentRows(e.Tool, width, method)...)
}

const contentIndent = "    "

const contentLimit = 4

var contentKinds = map[string]bool{"edit": true, "delete": true, "move": true, "execute": true, "switch_mode": true}

func contentRows(tool transcript.ToolCall, width int, method ansi.Method) []string {
	if !contentKinds[tool.Kind] && tool.Status != "failed" {
		return nil
	}
	return limitedRows(allContentRows(tool, width, method), tool.Kind == "execute" || tool.Status == "failed")
}

// limitedRows keeps the first contentLimit rows, or the last when fromEnd, with a note for the rest.
func limitedRows(rows []string, fromEnd bool) []string {
	if len(rows) <= contentLimit {
		return rows
	}
	more := contentIndent + fmt.Sprintf("… %d more lines · Ctrl-O shows all", len(rows)-contentLimit)
	if fromEnd {
		return append([]string{more}, rows[len(rows)-contentLimit:]...)
	}
	return append(rows[:contentLimit:contentLimit], more)
}

func allContentRows(tool transcript.ToolCall, width int, method ansi.Method) []string {
	var rows []string
	for _, item := range tool.Content {
		switch item.Type {
		case content.TypeDiff:
			rows = append(rows, diffRows(item, width, method)...)
		case content.TypeOther:
			rows = append(rows, contentIndent+"(Chorale can't show this "+item.ContentType+")")
		case content.TypeText:
			for _, line := range strings.Split(unfenced(item.Text), "\n") {
				for _, row := range transcript.Wrap(line, width-len(contentIndent), method) {
					rows = append(rows, contentIndent+row)
				}
			}
		}
	}
	return rows
}

// unfenced removes one fence of three or more backticks around the whole text.
func unfenced(text string) string {
	text = strings.TrimRight(text, "\n")
	lines := strings.Split(text, "\n")
	if len(lines) < 2 {
		return text
	}
	first, last := strings.TrimSpace(lines[0]), strings.TrimSpace(lines[len(lines)-1])
	ticks := len(first) - len(strings.TrimLeft(first, "`"))
	if ticks < 3 || last != strings.Repeat("`", len(last)) || len(last) < ticks {
		return text
	}
	return strings.Join(lines[1:len(lines)-1], "\n")
}

func diffRows(item content.Item, width int, method ansi.Method) []string {
	var rows []string
	old := ""
	if item.OldText != nil {
		old = *item.OldText
	} else {
		rows = append(rows, contentIndent+"(no old text given)")
	}
	for _, line := range linediff.Diff(old, item.NewText) {
		if line.Op == linediff.Same {
			continue
		}
		for _, row := range transcript.Wrap(line.Op.Marker()+line.Text, width-len(contentIndent), method) {
			rows = append(rows, contentIndent+row)
		}
	}
	return rows
}

func kindWords(kind string) string {
	if kind == "execute" {
		return "run"
	}
	return strings.ReplaceAll(kind, "_", " ")
}

func firstWord(title string) string {
	if fields := strings.Fields(title); len(fields) > 0 {
		return fields[0]
	}
	return ""
}

func indented(rows []string) []string {
	for i, row := range rows {
		rows[i] = textIndent + row
	}
	return rows
}

var planStatus = map[string]string{
	"completed":   "✓",
	"in progress": "▸",
	"pending":     "○",
}

func planRows(e *transcript.Entry, width int, method ansi.Method) []string {
	var rows []string
	for _, step := range e.Plan {
		rows = append(rows, indented(transcript.Wrap(planStatus[step.Status]+" "+step.Text, width-len(textIndent), method))...)
	}
	return rows
}

func belowWords(n int) string {
	if n == 1 {
		return "↓ 1 line below"
	}
	return fmt.Sprintf("↓ %d lines below", n)
}

// window returns the rows to show, and how many lie below them.
func window(all []string, room int, v View) ([]string, int) {
	if !v.Scrolled {
		return tail(all, room), 0
	}
	start := min(max(v.ScrollTop, 0), max(len(all)-room, 0))
	end := min(start+room, len(all))
	return all[start:end], len(all) - end
}

// Measure returns how many transcript rows fit and how many the transcript has.
func Measure(th theme.Theme, width, height int, v View) (room, total int) {
	box, _, _ := promptbox.Render(th, width, v.Prompt)
	return max(height-headerRows-1-len(box)-len(asked(th, v, width, height))-2, 0), len(transcriptRows(th, v, width))
}

func asked(th theme.Theme, v View, width, height int) []string {
	rows, _ := requestRows(th, v, width, RequestBudget(height, len(promptbox.StatusRows(v.Prompt.Status, width))))
	return rows
}

// titleRows wraps a title to at most maxTitleRows rows, the last saying how many were left out.
func titleRows(text string, width int, method ansi.Method) []string {
	rows := transcript.Wrap(text, width-len(textIndent), method)
	if len(rows) > maxTitleRows {
		left := len(rows) - (maxTitleRows - 1)
		rows = append(rows[:maxTitleRows-1], fmt.Sprintf("… %d more lines · Ctrl-O shows all", left))
	}
	return rows
}

// RequestHeight is how many rows the permission box takes, which is none when no request waits.
func RequestHeight(th theme.Theme, width, height, statusRows int, v View) int {
	rows, _ := requestRows(th, v, width, RequestBudget(height, statusRows))
	return len(rows)
}

// RequestBudget is how many rows the permission box may take: what is left of the window after
// the header, both rules, the key line, and a prompt box of one text row and statusRows status rows.
func RequestBudget(height, statusRows int) int {
	return max(height-headerRows-1-2-(3+statusRows), 3)
}
