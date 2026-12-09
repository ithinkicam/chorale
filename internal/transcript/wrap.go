package transcript

import (
	"strings"

	"github.com/charmbracelet/x/ansi"
)

// Wrap breaks text into rows no wider than width. Each line of the text keeps
// its leading spaces and starts a new row, and a line breaks at word
// boundaries, or inside a word only when the word is wider than the width.
func Wrap(text string, width int, method ansi.Method) []string {
	var rows []string
	for _, line := range strings.Split(text, "\n") {
		wrapped := method.Wrap(strings.TrimRight(line, " "), max(width, 1), "")
		rows = append(rows, strings.Split(wrapped, "\n")...)
	}
	return rows
}
