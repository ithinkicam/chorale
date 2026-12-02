# Design: harden the test checks

## Context

See `proposal.md` for why. The emulator the tests run, `x/vt`, parses output with `x/ansi` and applies colour with `ultraviolet.ReadStyle`. The reviews of the prompt editor showed that a pattern written by hand drifts from that parser in ways that are hard to see.

## Goals and non-goals

The goal is that no check in the harness or `e2e` accepts output that the emulator would show differently from what the check claims. The non-goals are changing what Chorale draws, and changing what counts as a failure for any existing test, except to make it stricter.

## Decisions

### One colour scanner, built on the emulator's parser

`termtest` gains a scanner that runs the raw bytes through `x/ansi`'s parser and collects every Select Graphic Rendition sequence it dispatches, whatever its introducer and whatever control characters sit inside it. For each sequence, it reads every parameter and sub-parameter as a number, the same way the parser does, including the low 31 bits it keeps of a long number.

`ColourCodes` keeps its meaning: it returns every sequence that sets or resets a foreground, background or underline colour, and says whether every colour it sets is a palette colour. Underline colour, 58 and 59, joins the list. Resets stay in it, because the colour-off tests want no colour code of any kind.

`e2e`'s `colourSetters`, which allows resets, becomes a filter over the same scanner rather than a second parser. Its table test, `TestSetsColour`, keeps every case it has and gains the forms the old pattern missed.

The alternative was to keep patching the patterns. Each round of review found a new gap, so the lead chose to match the parser instead.

### Kitty flags on their own

`termtest.Screen` already tracks the Kitty keyboard flags and `modifyOtherKeys` separately. It gains a method that returns the Kitty flags alone, and `TestKeyboardEnhancementsRequestedAndReleased` checks that the disambiguation flag is set while Chorale runs. `ModeKeyboardEnhancements` keeps its meaning for the exit check, where either mode left on is a failure.

### Enter as a real byte

A new end-to-end test types "run the tests", sends a carriage return, and waits for the no-agent message, then checks the prompt is kept. It has no scenario of its own, so it is named for what it checks, and it complements the model test for "Sending with no agent connected".

## Risks and trade-offs

The new scanner depends on `x/ansi`'s parser in tests. If a future `x/ansi` release changed how it parses, the harness would follow the emulator, which is the point, but a test could start failing for a reason outside Chorale. The scanner's own table test pins the forms it must find, so such a change shows up there first.
