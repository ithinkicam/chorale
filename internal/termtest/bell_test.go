package termtest

import (
	"bytes"
	"testing"

	tea "charm.land/bubbletea/v2"
)

func TestCountBellsLeavesOutTheOneThatEndsAClipboardCopy(t *testing.T) {
	data := []byte("a\ab\x1b]52;c;aGk=\x07c\x1b]52;c;aGk=\x1b\\\a")
	if got := CountBells(data); got != 2 {
		t.Errorf("CountBells found %d bells, want the 2 that stand alone", got)
	}
}

type ringer struct{}

func (ringer) Init() tea.Cmd {
	return tea.Batch(tea.Raw("\a"), tea.SetClipboard("copied"))
}
func (r ringer) Update(tea.Msg) (tea.Model, tea.Cmd) { return r, nil }
func (ringer) View() tea.View                        { return tea.NewView("hello") }

func TestAModelTermCountsTheBellsAProgramWrites(t *testing.T) {
	mt := StartModel(t, ringer{}, Options{Width: 60, Height: 20})
	mt.WaitForText("hello")

	mt.WaitFor("the bell", func(string) bool { return mt.Bells() > 0 })

	if got := mt.Bells(); got != 1 {
		t.Errorf("the program rang %d bells, want 1: the clipboard's own BEL doesn't count", got)
	}
}

func TestAModelTermKeepsEveryByteTheProgramWrites(t *testing.T) {
	mt := StartModel(t, ringer{}, Options{Width: 60, Height: 20})
	mt.WaitForText("hello")

	if !bytes.Contains(mt.Written(), []byte("hello")) || !bytes.Contains(mt.Written(), []byte("\x1b]52;")) {
		t.Errorf("the bytes written are %q, want the text drawn and the clipboard sequence", mt.Written())
	}
}
