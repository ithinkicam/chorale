package termtest

import "github.com/charmbracelet/x/ansi"

// CountBells returns how many bell characters data holds, leaving out the one that ends
// an operating system command, such as the clipboard's.
func CountBells(data []byte) int {
	var state byte
	var bells int
	for rest := data; len(rest) > 0; {
		seq, _, n, next := ansi.DecodeSequence(rest, state, nil)
		state, rest = next, rest[n:]
		if len(seq) == 1 && seq[0] == 0x07 {
			bells++
		}
	}
	return bells
}
