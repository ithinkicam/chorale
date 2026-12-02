# Design: harden the test checks

## Context

See `proposal.md` for why. The emulator the tests run, `x/vt`, parses output with `x/ansi` and applies colour with `ultraviolet.ReadStyle`. The reviews of the prompt editor showed that a pattern written by hand drifts from that parser in ways that are hard to see. The reviews of this proposal showed the parser has limits of its own: it reads at most 32 numbers in one code, it takes an escape byte that follows a broken character as part of that character, and it keeps only the low 31 bits of a long number.

## Goals and non-goals

The goal is that no check of Select Graphic Rendition colour codes, in the harness or in `e2e`, accepts a code that sets a colour in the emulator or in a real terminal. Every check stays at least as strict as it is now, by construction. The non-goals are in `proposal.md` under "Out of scope".

## Decisions

### Three views of each code, joined

`termtest` gains a scanner that returns every Select Graphic Rendition sequence in the raw bytes. A sequence counts if any of these three finds it:

1. The existing pattern, `\x1b\[([0-9;:]*)m`, unchanged. It holds the current floor, so no check can lose anything it finds now.
2. The emulator's view. The bytes go through `x/ansi`'s parser, and a sequence counts where the parser dispatches the command `m` with no prefix and no intermediate byte, which is exactly what `x/vt` applies as SGR. This catches the one-byte introducer, DEL, marker bytes and numbers after a colon, and it follows the emulator's own quirks, such as a backspace that clears a prefix.
3. A terminal's view. While the parser runs, the scanner keeps its own record of each control sequence: its introducer, any prefix byte, any intermediate byte and its final byte, reset only when a new sequence starts. Control characters inside a sequence are executed by a real terminal without changing the sequence, but `x/ansi` lets most of them overwrite its record of the command. So a sequence also counts where the scanner's own record says final byte `m`, no prefix and no intermediate byte. This catches `\x1b[31\x07m`, which a real terminal applies as red, and still leaves out Bubble Tea's `\x1b[>4;2m` and `\x1b[31 m`.

Where two views find the same bytes, the sequence counts once.

The alternative was to use the parser alone. Its limits, and its handling of control characters, would each have made some check less strict, so the lead chose the join.

### Classifying the numbers

The numbers are read straight from the sequence's bytes, not from the parser's parameter list, so there is no limit on how many a sequence has. Bytes a terminal ignores inside a sequence, control characters, DEL and marker bytes after the first parameter, are dropped, and what is left is split on `;` and `:`. Each parameter and sub-parameter is read as its digits are written. A number that is empty reads as 0, and a field that still isn't a number counts as a colour. A number too long to read, or above 107, counts as a colour, because the emulator keeps only its low bits and could read it as anything. Any 38, 48 or 58 counts as a colour, whatever follows it, as the current checks treat it, even where the emulator then sets nothing. 30 to 37, 40 to 47, 90 to 97 and 100 to 107 set colours. 39, 49 and 59 reset them.

`ColourCodes` keeps its meaning: it returns every sequence that sets or resets a foreground, background or underline colour, and says whether every colour it sets is one of the 16 palette colours named by 30 to 37, 40 to 47, 90 to 97 or 100 to 107. An extended colour, such as `38;5;1`, is never a palette colour, even with an index below 16, as now. Resets stay in its list, because the colour-off tests want no colour code of any kind.

The colour-on test's check that Chorale sent some colour counts only codes that set a colour, not ones that only reset it, so a stream of resets alone can't satisfy it.

`e2e`'s `colourSetters` becomes a filter over the same scanner, keeping sequences that set a colour and leaving out those that only reset one.

### Kitty flags on their own

`termtest.Screen` already tracks the Kitty keyboard flags and `modifyOtherKeys` separately. It gains a method that returns the Kitty flags alone, and `TestKeyboardEnhancementsRequestedAndReleased` checks that the disambiguation flag is set while Chorale runs. `ModeKeyboardEnhancements` keeps its meaning for the exit check, where either mode left on is a failure.

### Enter as a real byte

A new end-to-end test types "run the tests", sends a carriage return, and waits for the no-agent message, then checks the prompt is kept. It has no scenario of its own, so it is named for what it checks, and it complements the model test for "Sending with no agent connected".

### Showing a check can fail

End-to-end tests run a `chorale` binary that `termtest.BuildChorale` builds in a separate `go build`. A `go test -overlay` flag doesn't reach that build, so every overlay meant for the binary is passed through `GOFLAGS=-overlay=<file>`, from a path with no spaces, and the overlay file names the files it replaces by absolute paths, because that `go build` runs in `e2e/`.

## Test strategy

This change has no spec requirements. Its own checks are covered at these layers from `docs/testing.md`:

1. The scanner and `ColourCodes`: unit tests in `internal/termtest`, as tables of raw byte sequences, each pinning one form.
2. `colourSetters`: unit tests in `e2e` that call it on whole byte sequences, not only on parameter strings, plus the existing `TestSetsColour`.
3. The Kitty flags method: a unit test in `internal/termtest`.
4. The Kitty running check, Enter as a real byte and the longer waits: end-to-end tests through the real binary.

## Risks and trade-offs

The scanner now depends on `x/ansi`'s parser in tests. If a future `x/ansi` release changed how it parses, the parser pass would follow the emulator, which is the point, and the pattern pass would still hold the old floor. The table tests pin the forms the scanner must find, so a change shows up there first.

The join can only add findings, so a test could start failing where it passed before, if Chorale writes a code the old pattern missed. That would be a real finding about Chorale's output, not a false alarm.
