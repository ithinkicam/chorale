package linediff_test

import (
	"reflect"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/linediff"
)

func render(lines []linediff.Line) []string {
	var out []string
	for _, l := range lines {
		out = append(out, l.Op.Marker()+l.Text)
	}
	return out
}

func TestAChangedLineIsRemovedThenAdded(t *testing.T) {
	got := render(linediff.Diff("a\nb\nc\n", "a\nB\nc\n"))
	want := []string{"  a", "- b", "+ B", "  c"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the diff is %q, want %q", got, want)
	}
}

func TestANewFileIsAllAdded(t *testing.T) {
	got := render(linediff.Diff("", "one\ntwo\n"))
	want := []string{"+ one", "+ two"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the diff is %q, want %q", got, want)
	}
}

func TestADeletedFileIsAllRemoved(t *testing.T) {
	got := render(linediff.Diff("one\ntwo", ""))
	want := []string{"- one", "- two"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the diff is %q, want %q", got, want)
	}
}

func TestATextWithNoChangeHasNoChangedLines(t *testing.T) {
	lines := linediff.Diff("a\nb\n", "a\nb\n")
	if got := linediff.Changed(lines); len(got) != 0 {
		t.Errorf("the changed lines are %v, want none", got)
	}
	if len(lines) != 2 {
		t.Errorf("the whole diff has %d lines, want 2", len(lines))
	}
}

func TestOnlyTheLinesThatChangedAreInTheChangedView(t *testing.T) {
	got := render(linediff.Changed(linediff.Diff("a\nb\nc\nd\n", "a\nc\nd\ne\n")))
	want := []string{"- b", "+ e"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the changed lines are %q, want %q", got, want)
	}
}

func TestAMovedLineIsRemovedAndAddedNotKept(t *testing.T) {
	got := render(linediff.Diff("a\nb\nc\n", "b\nc\na\n"))
	want := []string{"- a", "  b", "  c", "+ a"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the diff is %q, want %q", got, want)
	}
}

func TestBlankLinesAreLinesToo(t *testing.T) {
	got := render(linediff.Diff("a\n\nb", "a\nb"))
	want := []string{"  a", "- ", "  b"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the diff is %q, want %q", got, want)
	}
}

func TestAHugeDifferenceIsAllRemovedThenAllAdded(t *testing.T) {
	oldText := strings.Repeat("x\n", 3000) + "same\n"
	newText := strings.Repeat("y\n", 3000) + "same\n"
	lines := linediff.Diff(oldText, newText)
	if len(lines) != 6001 || lines[0].Op != linediff.Removed || lines[3000].Op != linediff.Added || lines[6000].Op != linediff.Same {
		t.Errorf("the diff has %d lines, first %v, 3001st %v, last %v; want 6001 lines, removed, added, same",
			len(lines), lines[0].Op, lines[3000].Op, lines[len(lines)-1].Op)
	}
}
