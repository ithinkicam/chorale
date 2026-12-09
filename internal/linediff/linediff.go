// Package linediff compares two texts line by line.
package linediff

import "strings"

// Op says what a line of a diff is.
type Op int

// The kinds of line a diff has.
const (
	Same Op = iota
	Removed
	Added
)

// Marker returns the two characters that start a line of this kind: two spaces, "- " or "+ ".
func (o Op) Marker() string {
	switch o {
	case Removed:
		return "- "
	case Added:
		return "+ "
	}
	return "  "
}

// Line is one line of a diff, without its line break.
type Line struct {
	Op   Op
	Text string
}

// maxCells is the most table cells the comparison fills before it gives up on
// pairing lines inside the part that differs.
const maxCells = 4_000_000

// Diff returns the lines of newText and oldText in order, each marked Same, Removed or Added.
// The lines kept are a longest common subsequence of the two texts' lines, so a text
// that differs too much to compare cheaply is shown as all removed, then all added.
func Diff(oldText, newText string) []Line {
	oldLines, newLines := split(oldText), split(newText)
	prefix := 0
	for prefix < len(oldLines) && prefix < len(newLines) && oldLines[prefix] == newLines[prefix] {
		prefix++
	}
	suffix := 0
	for suffix < len(oldLines)-prefix && suffix < len(newLines)-prefix &&
		oldLines[len(oldLines)-1-suffix] == newLines[len(newLines)-1-suffix] {
		suffix++
	}
	var out []Line
	for _, l := range oldLines[:prefix] {
		out = append(out, Line{Same, l})
	}
	out = append(out, middle(oldLines[prefix:len(oldLines)-suffix], newLines[prefix:len(newLines)-suffix])...)
	for _, l := range oldLines[len(oldLines)-suffix:] {
		out = append(out, Line{Same, l})
	}
	return out
}

// Changed returns only the removed and added lines of a diff.
func Changed(lines []Line) []Line {
	var out []Line
	for _, l := range lines {
		if l.Op != Same {
			out = append(out, l)
		}
	}
	return out
}

func split(s string) []string {
	if s == "" {
		return nil
	}
	return strings.Split(strings.TrimSuffix(s, "\n"), "\n")
}

func middle(oldLines, newLines []string) []Line {
	var out []Line
	if len(oldLines)*len(newLines) > maxCells {
		for _, l := range oldLines {
			out = append(out, Line{Removed, l})
		}
		for _, l := range newLines {
			out = append(out, Line{Added, l})
		}
		return out
	}
	// common[i][j] is the length of the longest common subsequence of oldLines[i:] and newLines[j:].
	common := make([][]int, len(oldLines)+1)
	for i := range common {
		common[i] = make([]int, len(newLines)+1)
	}
	for i := len(oldLines) - 1; i >= 0; i-- {
		for j := len(newLines) - 1; j >= 0; j-- {
			if oldLines[i] == newLines[j] {
				common[i][j] = common[i+1][j+1] + 1
			} else {
				common[i][j] = max(common[i+1][j], common[i][j+1])
			}
		}
	}
	i, j := 0, 0
	for i < len(oldLines) || j < len(newLines) {
		switch {
		case i < len(oldLines) && j < len(newLines) && oldLines[i] == newLines[j]:
			out = append(out, Line{Same, oldLines[i]})
			i++
			j++
		case i < len(oldLines) && (j == len(newLines) || common[i+1][j] >= common[i][j+1]):
			out = append(out, Line{Removed, oldLines[i]})
			i++
		default:
			out = append(out, Line{Added, newLines[j]})
			j++
		}
	}
	return out
}
