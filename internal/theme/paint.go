package theme

import (
	"regexp"
	"strings"

	"github.com/charmbracelet/x/ansi"
)

const paintBackground = "\x1b[48;2;0;0;0;38;2;255;255;255m"

var resetsColour = regexp.MustCompile(`\x1b\[0?(;[0-9;:]*)?m`)

// Paint fills a width by height screen of content with the contrast background and white text,
// so no cell is left in the terminal's own colours.
func Paint(content string, width, height int) string {
	lines := strings.Split(content, "\n")
	for len(lines) < height {
		lines = append(lines, "")
	}
	for i, line := range lines {
		line = resetsColour.ReplaceAllStringFunc(line, func(code string) string { return code + paintBackground })
		if gap := width - ansi.StringWidth(line); gap > 0 {
			line += strings.Repeat(" ", gap)
		}
		lines[i] = paintBackground + line + "\x1b[m"
	}
	return strings.Join(lines, "\n")
}
