# Proposal: harden the test checks

## Why

Reviews during the prompt editor found places where Chorale's tests check less than they appear to. None of them hides a bug today, but each could let a future bug through. They were left for a change of their own because they touch the shared test harness, and `AGENTS.md` needs a change behind every piece of work, even one that changes no behaviour.

## What Changes

- `termtest.ColourCodes`, which the colour-off tests rely on, finds colour codes with a pattern that misses forms the terminal emulator still runs: the one-byte form of the escape that starts them, control characters and DEL inside a code, numbers after a colon, the underline colour, 58, and numbers too large to read. It finds them with the `x/ansi` parser instead, the same parser the emulator uses, and classifies every number in a code. `e2e`'s own `colourSetters` check is rebuilt on the same scanner, so there is one definition of a colour code.
- `termtest` can report the Kitty keyboard flags on their own. Today it reports only that some keyboard enhancement is on, which xterm's `modifyOtherKeys` also satisfies. The enhancements test then checks that Kitty key disambiguation in particular stays on while Chorale runs.
- An end-to-end test sends Enter as a real carriage return to the program, and checks that the no-agent message appears. Today only model tests press Enter.
- The end-to-end tests that wait 200 milliseconds of quiet before reading the screen wait `termtest.IdleSettle` instead, as the selection tests already do.
- `README.md`'s overview says what is built now: the prompt editor, not only milestone 0.

## Capabilities

### New Capabilities

None. This changes tests, the test harness and a document, so `.openspec.yaml` sets `skip_specs: true`. Nothing about how Chorale behaves for its user changes.

### Modified Capabilities

None.

## Impact

- `internal/termtest/colour.go`, `internal/termtest/screen.go` and their tests.
- `e2e/selection_test.go`, `e2e/colour_setters_test.go`, `e2e/keyboard_test.go`, `e2e/sessionlist_test.go`, `e2e/toosmall_test.go`, and a new Enter test.
- `README.md`.
- Every check stays at least as strict as it is. No production code changes.
