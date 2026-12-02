# Proposal: harden the test checks

## Why

Reviews during the prompt editor found places where Chorale's tests check less than they appear to. None of them hides a known bug, but each could let a future bug through. They were left for a change of their own because they touch the shared test harness, and `AGENTS.md` needs a change behind every piece of work, even one that changes no behaviour.

This is upkeep from milestone 1, "one Claude session", in `docs/plan.md`. It belongs to no milestone's features.

## What Changes

- `termtest.ColourCodes`, which the colour-off tests rely on, finds colour codes with a pattern that misses forms the terminal emulator still runs: the one-byte form of the escape that starts them, control characters, DEL and stray marker bytes inside a code, numbers after a colon, and the underline colour, 58 and 59. A second scan through the `x/ansi` parser, the same parser the emulator uses, finds those. A code counts if either scan finds it, so no check can become less strict than it is.
- Every number in a code is classified as the digits are written, not as the parser reduces them, so a very large number still counts as a colour. Any 38, 48 or 58 counts as a colour whether or not the emulator applies it.
- `e2e`'s own `colourSetters` check is rebuilt on the same scanner, so there is one definition of a colour code. It still allows resets, and `ColourCodes` still counts them.
- `termtest` can report the Kitty keyboard flags on their own. It reports only that some keyboard enhancement is on, which xterm's `modifyOtherKeys` also satisfies. The enhancements test then checks that Kitty key disambiguation in particular stays on while Chorale runs.
- An end-to-end test sends Enter as a real carriage return to the program, and checks that the no-agent message appears. No end-to-end test presses Enter.
- The end-to-end tests that wait 200 milliseconds of quiet before reading the screen wait `termtest.IdleSettle` instead, as the selection tests already do.
- `docs/testing.md`'s definition of a colour code, and `README.md`'s overview, describe the result.

## Out of scope

- Colour set by other means than Select Graphic Rendition codes, such as the operating system commands that set the terminal's default foreground, background and cursor colours, OSC 10, 11 and 12. No colour-off check looks at them, and none of Chorale's code writes them. A later change can add them.
- A separate Kitty keyboard stack for the main and alternate screens, which the Kitty protocol asks terminals to keep. `termtest` keeps one. Bubble Tea switches to the alternate screen before it pushes the flags, so one stack gives the right answer for Chorale. A later change can model both if that ever changes.
- The 200 millisecond wait in `internal/termtest/harness_test.go`, which tests the harness itself rather than Chorale's screen.
- The follow-ups to the Dependabot policy check, which wait for pull request 12 to reach `main`.

## Capabilities

### New Capabilities

None. This changes tests, the test harness and documents, so `.openspec.yaml` sets `skip_specs: true`. Nothing about how Chorale behaves for its user changes.

### Modified Capabilities

None.

## Impact

- `internal/termtest/colour.go`, `internal/termtest/screen.go` and their tests.
- `e2e/selection_test.go`, `e2e/colour_setters_test.go`, `e2e/keyboard_test.go`, `e2e/sessionlist_test.go`, `e2e/toosmall_test.go`, and a new Enter test.
- `docs/testing.md` and `README.md`.
- Every check stays at least as strict as it is. No production code changes.
