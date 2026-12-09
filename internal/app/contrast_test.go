package app_test

import (
	"fmt"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/theme"
)

func rgb(c interface{ RGBA() (r, g, b, a uint32) }) string {
	r, g, b, _ := c.RGBA()
	return fmt.Sprintf("#%02x%02x%02x", r>>8, g>>8, b>>8)
}

func TestSessionScreenInTheContrastTheme(t *testing.T) {
	opts := screen60x20
	opts.TrueColor = true
	contrast := goldenSession(t, opts, theme.Contrast())
	plain := goldenSession(t, screen60x20, theme.Terminal())

	allowed := map[string]bool{}
	for _, hex := range theme.ContrastColours() {
		allowed[hex] = true
	}
	screen := contrast.Screen()
	for y := range 20 {
		for x := range 60 {
			cell := screen.Cell(x, y)
			if cell.Bg == nil || rgb(cell.Bg) != theme.Background {
				t.Fatalf("the cell at column %d, row %d has the background %v, want %s", x, y, cell.Bg, theme.Background)
			}
			if cell.Text != " " && cell.Text != "" && !cell.Inverse && (cell.Fg == nil || !allowed[rgb(cell.Fg)]) {
				t.Fatalf("the cell %q at column %d, row %d has the text colour %v, want one of the theme's 24-bit colours", cell.Text, x, y, cell.Fg)
			}
		}
	}
	if got, want := strings.Join(contrast.Lines(), "\n"), strings.Join(plain.Lines(), "\n"); got != want {
		t.Errorf("the contrast theme shows different words from the default theme:\n%s\nwant\n%s", got, want)
	}
}
