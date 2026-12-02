package termtest

import (
	"slices"
	"strings"
	"testing"
)

func TestColourCodes(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want []ColourCode
	}{
		{"none", "plain \x1b[1mbold\x1b[0m \x1b[4munderline\x1b[22;24m", nil},
		{"palette foreground", "\x1b[31mx", []ColourCode{{Sequence: "\x1b[31m", Palette: true}}},
		{"bright background", "\x1b[105mx", []ColourCode{{Sequence: "\x1b[105m", Palette: true}}},
		{"default colours", "\x1b[39;49mx", []ColourCode{{Sequence: "\x1b[39;49m", Palette: true}}},
		{"colour among other attributes", "\x1b[1;32;4mx", []ColourCode{{Sequence: "\x1b[1;32;4m", Palette: true}}},
		{"256 colours", "\x1b[38;5;208mx", []ColourCode{{Sequence: "\x1b[38;5;208m", Palette: false}}},
		{"24-bit colon form", "\x1b[48:2::10:20:30mx", []ColourCode{{Sequence: "\x1b[48:2::10:20:30m", Palette: false}}},
		{"cursor moves are not colour", "\x1b[31;5H\x1b[2J", nil},
		{"private modes are not colour", "\x1b[?31h", nil},
		{"split across two", "\x1b[3", nil},
		{"one-byte introducer", "\x9b31mx", []ColourCode{{Sequence: "\x9b31m", Palette: true}}},
		{"bell before the numbers", "\x1b[\x0731mx", []ColourCode{{Sequence: "\x1b[\x0731m", Palette: true}}},
		{"backspace inside a number", "\x1b[3\x081mx", []ColourCode{{Sequence: "\x1b[3\x081m", Palette: true}}},
		{"bell before the final byte", "\x1b[31\x07mx", []ColourCode{{Sequence: "\x1b[31\x07m", Palette: true}}},
		{"DEL inside a number", "\x1b[3\x7f1mx", []ColourCode{{Sequence: "\x1b[3\x7f1m", Palette: true}}},
		{"marker byte inside a number", "\x1b[3?1mx", []ColourCode{{Sequence: "\x1b[3?1m", Palette: true}}},
		{"colour after a colon", "\x1b[1:35mx", []ColourCode{{Sequence: "\x1b[1:35m", Palette: true}}},
		{"extended colour after a colon", "\x1b[39:38:5:1mx", []ColourCode{{Sequence: "\x1b[39:38:5:1m", Palette: false}}},
		{"underline colour", "\x1b[58;5;1mx", []ColourCode{{Sequence: "\x1b[58;5;1m", Palette: false}}},
		{"default underline colour", "\x1b[59mx", []ColourCode{{Sequence: "\x1b[59m", Palette: true}}},
		{"leading zeros", "\x1b[035mx", []ColourCode{{Sequence: "\x1b[035m", Palette: true}}},
		{"33 parameters", "\x1b[" + strings.Repeat("1;", 32) + "31mx", []ColourCode{{Sequence: "\x1b[" + strings.Repeat("1;", 32) + "31m", Palette: true}}},
		{"escape after a lone UTF-8 lead byte", "\xc2\x1b[31mx", []ColourCode{{Sequence: "\x1b[31m", Palette: true}}},
		{"2147483648", "\x1b[2147483648mx", []ColourCode{{Sequence: "\x1b[2147483648m", Palette: false}}},
		{"2147483649", "\x1b[2147483649mx", []ColourCode{{Sequence: "\x1b[2147483649m", Palette: false}}},
		{"a number of 20 digits", "\x1b[18446744073709551651mx", []ColourCode{{Sequence: "\x1b[18446744073709551651m", Palette: false}}},
		{"a bare 38", "\x1b[38mx", []ColourCode{{Sequence: "\x1b[38m", Palette: false}}},
		{"an extended colour with a palette index", "\x1b[38;5;1mx", []ColourCode{{Sequence: "\x1b[38;5;1m", Palette: false}}},
		{"modifyOtherKeys is not colour", "\x1b[>4;2mx", nil},
		{"an intermediate byte is not colour", "\x1b[31 mx", nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := ColourCodes([]byte(c.raw)); !slices.Equal(got, c.want) {
				t.Fatalf("ColourCodes(%s) = %+v, want %+v", quote(c.raw), got, c.want)
			}
		})
	}
}
