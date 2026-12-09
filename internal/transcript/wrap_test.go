package transcript_test

import (
	"reflect"
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"

	"github.com/ithinkicam/chorale/internal/transcript"
)

func TestWrapBreaksAtWordsAndNeverWithinOneThatFits(t *testing.T) {
	rows := transcript.Wrap("the quick brown fox jumps over the lazy dog again", 20, ansi.WcWidth)
	want := []string{"the quick brown fox", "jumps over the lazy", "dog again"}
	if !reflect.DeepEqual(rows, want) {
		t.Errorf("the rows are %q, want %q", rows, want)
	}
}

func TestWrapKeepsLineBreaksAndLeadingSpaces(t *testing.T) {
	rows := transcript.Wrap("Steps:\n  one\n  two", 60, ansi.WcWidth)
	want := []string{"Steps:", "  one", "  two"}
	if !reflect.DeepEqual(rows, want) {
		t.Errorf("the rows are %q, want %q", rows, want)
	}
}

func TestWrapKeepsBlankLines(t *testing.T) {
	rows := transcript.Wrap("a\n\nb", 60, ansi.WcWidth)
	if want := []string{"a", "", "b"}; !reflect.DeepEqual(rows, want) {
		t.Errorf("the rows are %q, want %q", rows, want)
	}
}

func TestWrapBreaksAWordWiderThanTheWidth(t *testing.T) {
	rows := transcript.Wrap(strings.Repeat("x", 25), 10, ansi.WcWidth)
	if want := []string{"xxxxxxxxxx", "xxxxxxxxxx", "xxxxx"}; !reflect.DeepEqual(rows, want) {
		t.Errorf("the rows are %q, want %q", rows, want)
	}
}

func TestWrapCountsWideCharactersAsTwoColumns(t *testing.T) {
	rows := transcript.Wrap("你好你好你好", 8, ansi.WcWidth)
	for _, row := range rows {
		if w := ansi.WcWidth.StringWidth(row); w > 8 {
			t.Errorf("the row %q is %d columns wide, want at most 8", row, w)
		}
	}
	if len(rows) != 2 {
		t.Errorf("there are %d rows, want 2", len(rows))
	}
}
