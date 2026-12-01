package e2e

import "testing"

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
	}
	for _, tt := range tests {
		if got := setsColour(tt.params); got != tt.want {
			t.Errorf("setsColour(%q) = %v, want %v", tt.params, got, tt.want)
		}
	}
}
