package termtest

import (
	"image/color"
	"testing"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/colorprofile"
)

type staticModel struct{ content string }

func (staticModel) Init() tea.Cmd                         { return nil }
func (m staticModel) Update(tea.Msg) (tea.Model, tea.Cmd) { return m, nil }
func (m staticModel) View() tea.View                      { return tea.NewView(m.content) }

func TestReferenceDrawsStyledContentAtTheScreensSize(t *testing.T) {
	mt := StartModel(t, staticModel{}, Options{Width: 12, Height: 3})

	ref := mt.Reference("\x1b[1mhi\x1b[m\n\x1b[7mx\x1b[m")
	defer func() { _ = ref.Close() }() // closing a reference screen can't fail in a way that matters here

	if got := ref.Cell(0, 0); got.Text != "h" || !got.Bold {
		t.Errorf("Cell(0, 0) = %+v, want a bold h", got)
	}
	if got := ref.Cell(0, 1); got.Text != "x" || !got.Inverse {
		t.Errorf("Cell(0, 1) = %+v, want an inverse x", got)
	}
	if got := ref.Cell(11, 2); got.Text != " " {
		t.Errorf("Cell(11, 2) = %+v, want a blank cell", got)
	}
	if got := ref.Cell(12, 3); got != (Cell{}) {
		t.Errorf("Cell(12, 3) = %+v, want nothing outside the screen's 12 by 3", got)
	}
}

func TestReferenceReducesColoursLikeTheProgram(t *testing.T) {
	mt := StartModel(t, staticModel{}, Options{Width: 12, Height: 3})

	ref := mt.Reference("\x1b[38;2;18;52;86mm\x1b[m")
	defer func() { _ = ref.Close() }() // closing a reference screen can't fail in a way that matters here
	got := ref.Cell(0, 0).Fg

	original := color.RGBA{R: 0x12, G: 0x34, B: 0x56, A: 0xff}
	want := colorprofile.ANSI.Convert(original)
	if got == nil || !sameColour(got, want) {
		t.Errorf("Cell(0, 0).Fg = %v, want %v, the colour reduced to the 16-colour palette", got, want)
	}
}

func TestReferenceLeavesNoColourWhenColourIsOff(t *testing.T) {
	mt := StartModel(t, staticModel{}, Options{Width: 12, Height: 3, NoColor: true})

	ref := mt.Reference("\x1b[1;38;2;255;0;255mm\x1b[m")
	defer func() { _ = ref.Close() }() // closing a reference screen can't fail in a way that matters here
	got := ref.Cell(0, 0)

	if got.Fg != nil || !got.Bold {
		t.Errorf("Cell(0, 0) = %+v, want bold with no colour", got)
	}
}

func TestAModelStartedWithTrueColourKeepsItsColours(t *testing.T) {
	mt := StartModel(t, staticModel{content: "\x1b[38;2;18;52;86mm\x1b[m"}, Options{Width: 12, Height: 3, TrueColor: true})
	mt.WaitForText("m")

	got := mt.Screen().Cell(0, 0).Fg
	r, g, b, _ := got.RGBA()
	if got == nil || r>>8 != 18 || g>>8 != 52 || b>>8 != 86 {
		t.Errorf("the m has the colour %v, want 24-bit 18, 52, 86", got)
	}
}
