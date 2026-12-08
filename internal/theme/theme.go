// Package theme defines the styles Chorale's screens use, by role.
package theme

import "charm.land/lipgloss/v2"

// Names of the themes.
const (
	TerminalName = "terminal"
	ContrastName = "contrast"
)

// Background is the colour the contrast theme paints every cell with.
const Background = "#000000"

// Theme maps each role to a style. Focus and Selection use inverse video and
// no colour of their own.
type Theme struct {
	Name string

	Title, Muted, User, Agent, Success, Attention, Failure, Text lipgloss.Style
	Focus, Selection                                             lipgloss.Style
}

// Names returns the names of the themes there are.
func Names() []string { return []string{TerminalName, ContrastName} }

// ByName returns the theme called name, and whether there is one.
func ByName(name string) (Theme, bool) {
	switch name {
	case TerminalName:
		return Terminal(), true
	case ContrastName:
		return Contrast(), true
	}
	return Theme{}, false
}

// Terminal returns the theme that uses only the terminal's own palette.
func Terminal() Theme {
	return build(TerminalName, map[string]lipgloss.Style{
		"title":     lipgloss.NewStyle().Foreground(lipgloss.Magenta),
		"muted":     lipgloss.NewStyle().Foreground(lipgloss.BrightBlack),
		"user":      lipgloss.NewStyle().Foreground(lipgloss.Cyan),
		"agent":     lipgloss.NewStyle().Foreground(lipgloss.Blue),
		"success":   lipgloss.NewStyle().Foreground(lipgloss.Green),
		"attention": lipgloss.NewStyle().Foreground(lipgloss.Yellow),
		"failure":   lipgloss.NewStyle().Foreground(lipgloss.Red),
		"text":      lipgloss.NewStyle(),
	})
}

// Contrast returns the theme of fixed colours, each at least 7 to 1 against Background.
func Contrast() Theme {
	styles := map[string]lipgloss.Style{}
	for role, hex := range ContrastColours() {
		styles[role] = lipgloss.NewStyle().Foreground(lipgloss.Color(hex))
	}
	return build(ContrastName, styles)
}

// ContrastColours returns the contrast theme's text colour for each role, as hex.
func ContrastColours() map[string]string {
	return map[string]string{
		"title":     "#ffb8e0",
		"user":      "#80dcff",
		"agent":     "#c8b4ff",
		"success":   "#8dff9a",
		"attention": "#ffe066",
		"failure":   "#ff9a9a",
		"text":      "#ffffff",
		"muted":     "#e4e4e4",
	}
}

// Roles returns the names of the roles that carry a text colour.
func Roles() []string {
	return []string{"title", "muted", "user", "agent", "success", "attention", "failure", "text"}
}

func build(name string, colours map[string]lipgloss.Style) Theme {
	inverse := colours["text"].Reverse(true)
	return Theme{
		Name:      name,
		Title:     colours["title"].Bold(true),
		Muted:     colours["muted"],
		User:      colours["user"],
		Agent:     colours["agent"],
		Success:   colours["success"],
		Attention: colours["attention"],
		Failure:   colours["failure"],
		Text:      colours["text"],
		Focus:     inverse,
		Selection: inverse,
	}
}
