package termtest

import (
	"image/color"
	"testing"

	"github.com/charmbracelet/x/ansi"
)

func TestScreenCellReadsTextAndStyle(t *testing.T) {
	s := NewScreen(20, 3)
	write(t, s, "ab\x1b[7;34mcd\x1b[m\x1b[44mef\x1b[m合\x1b[1mB\x1b[m")

	cases := []struct {
		x    int
		want Cell
	}{
		{0, Cell{Text: "a"}},
		{2, Cell{Text: "c", Inverse: true, Fg: ansi.Blue}},
		{3, Cell{Text: "d", Inverse: true, Fg: ansi.Blue}},
		{4, Cell{Text: "e", Bg: ansi.Blue}},
		{6, Cell{Text: "合"}},
		{7, Cell{}},
		{8, Cell{Text: "B", Bold: true}},
	}
	for _, c := range cases {
		got := s.Cell(c.x, 0)
		if got.Text != c.want.Text || got.Inverse != c.want.Inverse || got.Bold != c.want.Bold ||
			!sameColour(got.Fg, c.want.Fg) || !sameColour(got.Bg, c.want.Bg) {
			t.Errorf("Cell(%d, 0) = %+v, want %+v", c.x, got, c.want)
		}
	}
}

func TestScreenCellReadsUnderlineAndStrikethrough(t *testing.T) {
	s := NewScreen(20, 3)
	write(t, s, "a\x1b[4mb\x1b[m\x1b[4:3mc\x1b[m\x1b[9md\x1b[m")

	cases := []struct {
		x                        int
		underline, strikethrough bool
	}{
		{0, false, false},
		{1, true, false},
		{2, true, false},
		{3, false, true},
	}
	for _, c := range cases {
		got := s.Cell(c.x, 0)
		if got.Underline != c.underline || got.Strikethrough != c.strikethrough {
			t.Errorf("Cell(%d, 0) underline %v, strikethrough %v, want %v and %v",
				c.x, got.Underline, got.Strikethrough, c.underline, c.strikethrough)
		}
	}
}

func TestScreenCellOutsideTheScreenIsBlank(t *testing.T) {
	s := NewScreen(4, 2)
	if got := s.Cell(10, 10); got != (Cell{}) {
		t.Errorf("Cell(10, 10) = %+v, want a blank cell", got)
	}
}

func sameColour(a, b color.Color) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	ar, ag, ab, aa := a.RGBA()
	br, bg, bb, ba := b.RGBA()
	return ar == br && ag == bg && ab == bb && aa == ba
}

func TestScreenSizeFollowsResize(t *testing.T) {
	s := NewScreen(20, 3)
	if w, h := s.Size(); w != 20 || h != 3 {
		t.Errorf("Size() = %d by %d, want 20 by 3", w, h)
	}
	s.Resize(8, 5)
	if w, h := s.Size(); w != 8 || h != 5 {
		t.Errorf("Size() after Resize = %d by %d, want 8 by 5", w, h)
	}
}
