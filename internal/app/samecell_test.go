package app_test

import (
	"image/color"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/termtest"
)

func TestSameCellIgnoresInvisibleStyleOnBlankCells(t *testing.T) {
	red := color.RGBA{R: 255, A: 255}
	blue := color.RGBA{B: 255, A: 255}
	tests := []struct {
		name string
		a, b termtest.Cell
		want bool
	}{
		{"blank cells", termtest.Cell{Text: " "}, termtest.Cell{Text: ""}, true},
		{"bold against plain blank", termtest.Cell{Text: " ", Bold: true}, termtest.Cell{Text: " "}, true},
		{"foreground on a blank", termtest.Cell{Text: " ", Fg: red}, termtest.Cell{Text: " "}, true},
		{"background on a blank", termtest.Cell{Text: " ", Bg: red}, termtest.Cell{Text: " "}, false},
		{"another background on a blank", termtest.Cell{Text: " ", Bg: red}, termtest.Cell{Text: " ", Bg: blue}, false},
		{"inverse blank against plain blank", termtest.Cell{Text: " ", Inverse: true}, termtest.Cell{Text: " "}, false},
		{"bold inverse blank against inverse blank", termtest.Cell{Text: " ", Inverse: true, Bold: true}, termtest.Cell{Text: " ", Inverse: true}, false},
		{"underlined blanks in different foregrounds", termtest.Cell{Text: " ", Underline: true, Fg: red}, termtest.Cell{Text: " ", Underline: true, Fg: blue}, false},
		{"struck-through blanks in different foregrounds", termtest.Cell{Text: " ", Strikethrough: true, Fg: red}, termtest.Cell{Text: " ", Strikethrough: true, Fg: blue}, false},
		{"underlined blank against plain blank", termtest.Cell{Text: " ", Underline: true}, termtest.Cell{Text: " "}, false},
		{"bold letter against plain letter", termtest.Cell{Text: "P", Bold: true}, termtest.Cell{Text: "P"}, false},
		{"letter in another colour", termtest.Cell{Text: "P", Fg: red}, termtest.Cell{Text: "P", Fg: blue}, false},
		{"different letters", termtest.Cell{Text: "P"}, termtest.Cell{Text: "Q"}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := sameCell(tt.a, tt.b); got != tt.want {
				t.Errorf("sameCell(%+v, %+v) = %v, want %v", tt.a, tt.b, got, tt.want)
			}
		})
	}
}

func TestFirstDifferenceNamesBothSizesWhenTheyDiffer(t *testing.T) {
	screen := termtest.NewScreen(10, 3)
	defer func() { _ = screen.Close() }() // closing a screen can't fail in a way that matters here
	want := termtest.NewScreen(9, 2)
	defer func() { _ = want.Close() }() // closing a screen can't fail in a way that matters here

	got := firstDifference(screen, want)

	for _, part := range []string{"10 by 3", "9 by 2"} {
		if !strings.Contains(got, part) {
			t.Errorf("firstDifference = %q, want it to name the size %s", got, part)
		}
	}
}
