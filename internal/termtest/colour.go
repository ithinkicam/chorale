package termtest

import (
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/charmbracelet/x/ansi"
	"github.com/charmbracelet/x/ansi/parser"
)

// ColourCode is one Select Graphic Rendition sequence that sets or resets a
// foreground, background or underline colour.
type ColourCode struct {
	Sequence string
	// Sets reports whether it sets a colour, rather than only resetting one to the default.
	Sets bool
	// Palette reports whether every colour it sets is one of the terminal's 16 palette colours.
	Palette bool
}

// ColourCodes returns every colour code in raw, in order, including those
// that only reset a colour to the default.
func ColourCodes(raw []byte) []ColourCode {
	var out []ColourCode
	for _, s := range sgrSpans(raw) {
		sequence := string(raw[s.start:s.end])
		sets, resets, palette := classifySGR(sequence)
		if sets || resets {
			out = append(out, ColourCode{Sequence: sequence, Sets: sets, Palette: palette})
		}
	}
	return out
}

type span struct{ start, end int }

// sgrSpans joins three views of the Select Graphic Rendition sequences in
// raw: a pattern, the emulator's parser, and a terminal that executes control
// characters without changing the sequence they interrupt.
func sgrSpans(raw []byte) []span {
	emulator, terminal := parserViews(raw)
	all := slices.Concat(patternView(raw), emulator, terminal)
	slices.SortFunc(all, func(a, b span) int {
		if a.start != b.start {
			return a.start - b.start
		}
		return a.end - b.end
	})
	return slices.Compact(all)
}

var sgrPattern = regexp.MustCompile(`\x1b\[[0-9;:]*m`)

func patternView(raw []byte) []span {
	var out []span
	for _, m := range sgrPattern.FindAllIndex(raw, -1) {
		out = append(out, span{m[0], m[1]})
	}
	return out
}

// parserViews runs raw through the parser x/vt uses. The emulator's view is
// every sequence the parser dispatches as a plain `m`. The terminal's view
// keeps its own record of each sequence's prefix, intermediate and final
// byte, which control characters inside the sequence don't change.
func parserViews(raw []byte) (emulator, terminal []span) {
	p := ansi.NewParser()
	var dispatched ansi.Cmd
	var didDispatch bool
	p.SetHandler(ansi.Handler{HandleCsi: func(cmd ansi.Cmd, _ ansi.Params) {
		dispatched, didDispatch = cmd, true
	}})

	escAt := -1
	var start int
	var prefix, intermediate byte
	inSequence := false
	for i, b := range raw {
		before := p.State()
		didDispatch = false
		p.Advance(b)
		after := p.State()

		if b == ansi.ESC && after == parser.EscapeState {
			escAt = i
		}
		if after == parser.CsiEntryState && before != parser.CsiEntryState {
			start, prefix, intermediate, inSequence = i, 0, 0, true
			if b == '[' {
				start = escAt
			}
			continue
		}
		if !inSequence {
			continue
		}
		switch {
		case before == parser.CsiEntryState && b >= 0x3c && b <= 0x3f:
			prefix = b
		case b >= 0x20 && b <= 0x2f:
			intermediate = b
		}
		if didDispatch && dispatched.Final() == 'm' && dispatched.Prefix() == 0 && dispatched.Intermediate() == 0 {
			emulator = append(emulator, span{start, i + 1})
		}
		if !inCsi(after) {
			if b == 'm' && prefix == 0 && intermediate == 0 {
				terminal = append(terminal, span{start, i + 1})
			}
			inSequence = false
		}
	}
	return emulator, terminal
}

func inCsi(s parser.State) bool {
	switch s {
	case parser.CsiEntryState, parser.CsiParamState, parser.CsiIntermediateState:
		return true
	}
	return false
}

// classifySGR reads a sequence's numbers as their digits are written, after
// dropping the bytes a terminal ignores inside a sequence.
func classifySGR(sequence string) (sets, resets, palette bool) {
	body := strings.TrimPrefix(strings.TrimPrefix(sequence, "\x1b["), "\x9b")
	body = body[:len(body)-1]
	body = strings.Map(func(r rune) rune {
		switch {
		case r < 0x20, r == 0x7f, r >= 0x3c && r <= 0x3f:
			return -1
		case r == ':':
			return ';'
		}
		return r
	}, body)

	palette = true
	for _, field := range strings.Split(body, ";") {
		if field == "" {
			field = "0"
		}
		n, err := strconv.Atoi(field)
		switch {
		case err != nil, n > 107, n == 38, n == 48, n == 58:
			sets, palette = true, false
		case n >= 30 && n <= 37, n >= 40 && n <= 47, n >= 90 && n <= 97, n >= 100 && n <= 107:
			sets = true
		case n == 39, n == 49, n == 59:
			resets = true
		}
	}
	return sets, resets, palette
}
