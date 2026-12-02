package e2e

import (
	"slices"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/termtest"
)

func TestSetsColour(t *testing.T) {
	tests := []struct {
		params string
		want   bool
	}{
		{"", false},
		{"0", false},
		{"39", false},
		{"49", false},
		{"59", false},
		{"1", false},
		{"7", false},
		{"4:3", false},
		{"1;7", false},
		{"35", true},
		{"1;35;7", true},
		{"95", true},
		{"105", true},
		{"38;5;35", true},
		{"38;05;196", true},
		{"38:5:35", true},
		{"38;2;1;2;3", true},
		{"38:2::1:2:3", true},
		{"48;002;10;20;30", true},
		{"58;5;1", true},
		{"58;05;200", true},
		{"38;1", true},
		{"48;1", true},
		{"58;1", true},
		{"38", true},
		{"7;38;5;1", true},
		{"039", false},
		{"0:0", false},
		{"39:35", true},
		{"049:31", true},
		{"39:58:5:1", true},
		{"1:35", true},
		{"7:35", true},
		{"4:35", true},
		{"4:3:31", true},
		{":35", true},
		{"0:38:5:196", true},
		{"035", true},
		{"038;5;1", true},
		{"2147483683", true},
		{"108", true},
		{"18446744073709551651", true},
		{"2147483648", true},
		{"2147483649", true},
	}
	for _, tt := range tests {
		if got := setsColour(tt.params); got != tt.want {
			t.Errorf("setsColour(%q) = %v, want %v", tt.params, got, tt.want)
		}
	}
}

// setsSomeColour reports whether any of codes sets a colour, rather than
// only resetting one.
func setsSomeColour(codes []termtest.ColourCode) bool {
	for _, c := range codes {
		if c.Sets {
			return true
		}
	}
	return false
}

func TestSetsSomeColourIgnoresResets(t *testing.T) {
	tests := []struct {
		raw  string
		want bool
	}{
		{"\x1b[39m\x1b[49;59m\x1b[0m", false},
		{"\x1b[1m\x1b[39mx", false},
		{"\x1b[39m\x1b[31mx", true},
	}
	for _, tt := range tests {
		if got := setsSomeColour(termtest.ColourCodes([]byte(tt.raw))); got != tt.want {
			t.Errorf("setsSomeColour(ColourCodes(%q)) = %v, want %v", tt.raw, got, tt.want)
		}
	}
}

func TestColourSettersFindEveryForm(t *testing.T) {
	thirtyThree := "\x1b[" + strings.Repeat("1;", 32) + "31m"
	tests := []struct {
		name string
		raw  string
		want []string
	}{
		{"one-byte introducer", "\x9b31mx", []string{"\x9b31m"}},
		{"bell before the numbers", "\x1b[\x0731mx", []string{"\x1b[\x0731m"}},
		{"backspace inside a number", "\x1b[3\x081mx", []string{"\x1b[3\x081m"}},
		{"bell before the final byte", "\x1b[31\x07mx", []string{"\x1b[31\x07m"}},
		{"DEL inside a number", "\x1b[3\x7f1mx", []string{"\x1b[3\x7f1m"}},
		{"marker byte inside a number", "\x1b[3?1mx", []string{"\x1b[3?1m"}},
		{"backspace clearing a prefix", "\x1b[>\x0831mx", []string{"\x1b[>\x0831m"}},
		{"colour after a colon", "\x1b[1:35mx", []string{"\x1b[1:35m"}},
		{"extended colour after a colon", "\x1b[39:38:5:1mx", []string{"\x1b[39:38:5:1m"}},
		{"underline colour", "\x1b[58;5;1mx", []string{"\x1b[58;5;1m"}},
		{"default underline colour alone", "\x1b[59mx", nil},
		{"leading zeros", "\x1b[035mx", []string{"\x1b[035m"}},
		{"33 parameters", thirtyThree + "x", []string{thirtyThree}},
		{"escape after a lone UTF-8 lead byte", "\xc2\x1b[31mx", []string{"\x1b[31m"}},
		{"2147483648", "\x1b[2147483648mx", []string{"\x1b[2147483648m"}},
		{"2147483649", "\x1b[2147483649mx", []string{"\x1b[2147483649m"}},
		{"a number of 20 digits", "\x1b[18446744073709551651mx", []string{"\x1b[18446744073709551651m"}},
		{"a bare 38", "\x1b[38mx", []string{"\x1b[38m"}},
		{"modifyOtherKeys", "\x1b[>4;2mx", nil},
		{"an intermediate byte", "\x1b[31 mx", nil},
		{"resets only", "\x1b[39;49m\x1b[0mx", nil},
	}
	for _, tt := range tests {
		if got := colourSetters([]byte(tt.raw)); !slices.Equal(got, tt.want) {
			t.Errorf("%s: colourSetters(%q) = %q, want %q", tt.name, tt.raw, got, tt.want)
		}
	}
}
