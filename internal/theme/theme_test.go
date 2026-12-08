package theme_test

import (
	"image/color"
	"testing"

	"charm.land/lipgloss/v2"

	"github.com/ithinkicam/chorale/internal/theme"
)

func foregrounds(th theme.Theme) map[string]color.Color {
	return map[string]color.Color{
		"title":     th.Title.GetForeground(),
		"muted":     th.Muted.GetForeground(),
		"user":      th.User.GetForeground(),
		"agent":     th.Agent.GetForeground(),
		"success":   th.Success.GetForeground(),
		"attention": th.Attention.GetForeground(),
		"failure":   th.Failure.GetForeground(),
		"text":      th.Text.GetForeground(),
	}
}

func TestTheContrastThemeMapsEachRoleToItsColour(t *testing.T) {
	got := foregrounds(theme.Contrast())
	for role, hex := range theme.ContrastColours() {
		want := lipgloss.Color(hex)
		if got[role] != want {
			t.Errorf("the contrast theme's %s role is %v, want %v", role, got[role], want)
		}
	}
	if len(got) != len(theme.ContrastColours()) {
		t.Errorf("the contrast theme has %d coloured roles, want %d", len(got), len(theme.ContrastColours()))
	}
}

func TestTheTerminalThemeUsesOnlyThePalette(t *testing.T) {
	want := map[string]color.Color{
		"title":     lipgloss.Magenta,
		"muted":     lipgloss.BrightBlack,
		"user":      lipgloss.Cyan,
		"agent":     lipgloss.Blue,
		"success":   lipgloss.Green,
		"attention": lipgloss.Yellow,
		"failure":   lipgloss.Red,
	}
	got := foregrounds(theme.Terminal())
	for role, colour := range want {
		if got[role] != colour {
			t.Errorf("the terminal theme's %s role is %v, want %v", role, got[role], colour)
		}
	}
	if _, ok := got["text"].(lipgloss.NoColor); !ok {
		t.Errorf("the terminal theme's text role is %v, want the terminal's own colour", got["text"])
	}
}

func TestFocusAndSelectionAreInverseVideoInBothThemes(t *testing.T) {
	for _, th := range []theme.Theme{theme.Terminal(), theme.Contrast()} {
		if !th.Focus.GetReverse() || !th.Selection.GetReverse() {
			t.Errorf("in the %s theme, focus reverse is %v and selection reverse is %v, want both true",
				th.Name, th.Focus.GetReverse(), th.Selection.GetReverse())
		}
	}
}

func TestEveryColouredRoleHasAContrastColour(t *testing.T) {
	colours := theme.ContrastColours()
	for _, role := range theme.Roles() {
		if _, ok := colours[role]; !ok {
			t.Errorf("the role %s has no contrast colour", role)
		}
	}
	if len(colours) != len(theme.Roles()) {
		t.Errorf("there are %d contrast colours, want one for each of the %d roles", len(colours), len(theme.Roles()))
	}
}

func TestByNameFindsTheThemesThereAre(t *testing.T) {
	for _, name := range theme.Names() {
		got, ok := theme.ByName(name)
		if !ok || got.Name != name {
			t.Errorf("ByName(%q) is %q, %v, want that theme", name, got.Name, ok)
		}
	}
	if _, ok := theme.ByName("neon"); ok {
		t.Error("ByName(\"neon\") found a theme, want none")
	}
}
