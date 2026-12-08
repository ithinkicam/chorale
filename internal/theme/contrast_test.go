package theme_test

import (
	"math"
	"strconv"
	"testing"

	"github.com/ithinkicam/chorale/internal/theme"
)

func TestTheContrastThemesColoursPass7To1(t *testing.T) {
	background := luminance(t, theme.Background)
	for role, hex := range theme.ContrastColours() {
		text := luminance(t, hex)
		ratio := (math.Max(text, background) + 0.05) / (math.Min(text, background) + 0.05)
		if ratio < 7 {
			t.Errorf("the %s colour %s has a contrast ratio of %.1f against %s, want at least 7", role, hex, ratio, theme.Background)
		}
	}
}

func luminance(t *testing.T, hex string) float64 {
	t.Helper()
	if len(hex) != 7 || hex[0] != '#' {
		t.Fatalf("colour %q is not #rrggbb", hex)
	}
	var channels [3]float64
	for i := range channels {
		n, err := strconv.ParseUint(hex[1+2*i:3+2*i], 16, 8)
		if err != nil {
			t.Fatalf("colour %q: %v", hex, err)
		}
		c := float64(n) / 255
		if c <= 0.03928 {
			channels[i] = c / 12.92
		} else {
			channels[i] = math.Pow((c+0.055)/1.055, 2.4)
		}
	}
	return 0.2126*channels[0] + 0.7152*channels[1] + 0.0722*channels[2]
}
