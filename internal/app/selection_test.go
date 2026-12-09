package app_test

import (
	"slices"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/termtest"
)

var (
	shiftLeft = named(tea.KeyLeft, tea.ModShift)
	enter     = named(tea.KeyEnter, 0)
)

// inverseColumns returns the screen columns, counted from 1, of the cells in
// inverse video on the given text row of the prompt box, counted from 1.
func (s *session) inverseColumns(row int) []int {
	s.t.Helper()
	lines := s.frame()
	y := labelRow(s.t, lines) + row
	width, _ := s.mt.Screen().Size()
	var columns []int
	for x := range width {
		if s.mt.Screen().Cell(x, y).Inverse {
			columns = append(columns, x+1)
		}
	}
	return columns
}

func (s *session) wantInverseColumns(row int, first, last int) {
	s.t.Helper()
	var want []int
	for col := first; col <= last; col++ {
		want = append(want, col)
	}
	if got := s.inverseColumns(row); !slices.Equal(got, want) {
		s.t.Errorf("text row %d has inverse cells in columns %v, want %v", row, got, want)
	}
}

func (s *session) wantStatusRow(want string) {
	s.t.Helper()
	lines := s.frame()
	if got := strings.TrimRight(lines[len(lines)-2], " "); got != want {
		s.t.Errorf("the status row reads %q, want %q", got, want)
	}
}

func TestTheStatusRowCountsTheSelectedCharacters(t *testing.T) {
	s := startPromptSession(t)
	s.givenSelected("run the tests", 5)

	s.wantStatusRow("  5 characters selected")
}

func TestOneSelectedCharacterIsSingular(t *testing.T) {
	s := startPromptSession(t)
	s.givenSelected("run the tests", 1)

	s.wantStatusRow("  1 character selected")
}

func TestAnEmojiCountsAsOneSelectedCharacter(t *testing.T) {
	s := startPromptSession(t)
	s.givenSelected("go 🎵", 1)

	s.wantStatusRow("  1 character selected")
	s.wantInverseColumns(1, 6, 6)
}

func TestTheCountFollowsAGrowingSelection(t *testing.T) {
	s := startPromptSession(t)
	s.givenSelected("run the tests", 5)

	s.press(shiftLeft)
	s.wantStatusRow("  6 characters selected")

	s.press(shiftLeft)
	s.wantStatusRow("  7 characters selected")
}

func TestTheCountGoesWhenTheSelectionDoes(t *testing.T) {
	s := startPromptSession(t)
	s.givenSelected("run the tests", 5)
	s.wantStatusRow("  5 characters selected")

	s.press(right)

	s.wantStatusRow("")
	s.wantScreenWithout("selected")
}

func TestAnotherMessageTakesTheStatusRowFromTheCount(t *testing.T) {
	s := startDownSession(t, "no.")
	s.givenSelected("run the tests", 5)
	s.wantStatusRow("  5 characters selected")

	s.press(enter)

	s.wantStatusRow("  The Chorale service couldn't be started: no. Trying again.")
	s.wantScreenWithout("characters selected")
}

func TestASelectedLineBreakCountsAndDrawsNothing(t *testing.T) {
	s := startPromptSession(t)
	s.givenAtEnd("one\ntwo")

	s.press(named('a', tea.ModCtrl|tea.ModShift))

	s.wantStatusRow("  7 characters selected")
	s.wantInverseColumns(1, 3, 5)
	s.wantInverseColumns(2, 3, 5)
}

func TestASelectionAcrossASoftWrapIsDrawnOnBothRows(t *testing.T) {
	s := startPromptSession(t)
	s.givenSelected(words(15), 24)

	s.wantBoxRows(words(11), words(4))
	s.wantStatusRow("  24 characters selected")
	s.wantInverseColumns(1, 3+50, 3+54)
	s.wantInverseColumns(2, 3, 3+18)
}

func TestSelectionWithColourOnUsesOnlyInverseVideoOnExactlyTheSelectedCells(t *testing.T) {
	s := startPromptSession(t)
	s.givenSelected("run the tests", 5)

	s.wantInverseColumns(1, 11, 15)
	lines := s.frame()
	y := labelRow(t, lines) + 1
	width, _ := s.mt.Screen().Size()
	row := []rune("  run the tests" + strings.Repeat(" ", width-len("  run the tests")))
	for x := range width {
		cell := s.mt.Screen().Cell(x, y)
		text := cell.Text
		if text == "" {
			text = " "
		}
		if text != string(row[x]) {
			t.Errorf("column %d shows %q, want %q", x+1, text, string(row[x]))
		}
		if cell.Fg != nil || cell.Bg != nil {
			t.Errorf("column %d, %q has foreground %v and background %v, want neither", x+1, text, cell.Fg, cell.Bg)
		}
	}
}

func TestSelectionWithColourOffUsesOnlyInverseVideo(t *testing.T) {
	s := startSession(t, termtest.Options{Width: 60, Height: 20, NoColor: true})
	s.givenSelected("run the tests", 5)

	s.wantInverseColumns(1, 11, 15)
	s.wantStatusRow("  5 characters selected")
	lines := s.frame()
	y := labelRow(t, lines) + 1
	for col := range 13 {
		if cell := s.mt.Screen().Cell(2+col, y); cell.Fg != nil {
			t.Errorf("column %d, %q has a foreground colour with colour off", 3+col, cell.Text)
		}
	}
}

func (s *session) wantNoInverseCells(row int) {
	s.t.Helper()
	if got := s.inverseColumns(row); len(got) != 0 {
		s.t.Errorf("text row %d has inverse cells in columns %v, want none", row, got)
	}
}

func TestASelectionThatStartsWhereARowWrapsIsDrawnOnTheLaterRowOnly(t *testing.T) {
	s := startPromptSession(t)
	s.givenSelected(words(15), 19)

	s.wantBoxRows(words(11), words(4))
	s.wantStatusRow("  19 characters selected")
	s.wantNoInverseCells(1)
	s.wantInverseColumns(2, 3, 3+18)
}

func TestASelectionThatEndsWhereARowWrapsKeepsTheTrailingSpaceInverse(t *testing.T) {
	s := startPromptSession(t)
	s.given(words(15), 55)
	for range 5 {
		s.press(shiftLeft)
	}

	s.wantBoxRows(words(11), words(4))
	s.wantStatusRow("  5 characters selected")
	s.wantInverseColumns(1, 3+50, 3+54)
	s.wantNoInverseCells(2)
}

func TestASelectedLineBreakAloneDrawsNoCell(t *testing.T) {
	s := startPromptSession(t)
	s.given("one\ntwo", 3)

	s.press(named(tea.KeyRight, tea.ModShift))

	s.wantStatusRow("  1 character selected")
	s.wantNoInverseCells(1)
	s.wantNoInverseCells(2)
}

func TestASelectionPartlyScrolledOutOfViewDrawsOnlyTheRowsInView(t *testing.T) {
	s := startPromptSession(t)
	s.givenAtEnd(numberedLines(20))
	s.press(optionUp)
	for range 13 {
		s.press(named(tea.KeyDown, tea.ModShift))
	}

	s.wantBoxRows("line 7", "line 8", "line 9", "line 10", "line 11", "line 12", "line 13", "line 14")
	s.wantLabel("▸ Prompt · 6 lines above · 6 lines below")
	s.wantStatusRow("  95 characters selected")
	for row := 1; row <= 3; row++ {
		s.wantInverseColumns(row, 3, 3+5)
	}
	for row := 4; row <= 7; row++ {
		s.wantInverseColumns(row, 3, 3+6)
	}
	s.wantNoInverseCells(8)
}

func TestAnAccentedLetterIsOneSelectedCharacter(t *testing.T) {
	s := startPromptSession(t)
	s.typeText("cafe")
	s.typeText("́")

	s.press(shiftLeft)

	s.wantBoxRows("café")
	s.wantStatusRow("  1 character selected")
	s.wantInverseColumns(1, 3+3, 3+3)
}
