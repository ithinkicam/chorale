# Tasks

This change has no specs, so no task maps to a scenario. Every change to a check is still test first: the case it must catch is written and watched failing before the check changes. No check may become less strict. Show each new check can fail with `go test -overlay`, and gate every commit on `make test`, `make lint` and `make e2e`.

## 1. One colour scanner

- [ ] 1.1 Write table tests for a new scanner in `internal/termtest`, covering every form `design.md` lists: the one-byte introducer, control characters and DEL inside a code, numbers after a colon, 58 and 59, leading zeros, and a number too long to read. Watch them fail because the scanner doesn't exist
- [ ] 1.2 Build the scanner on `x/ansi`'s parser, and make `ColourCodes` use it. Verify every existing test still passes, and that `ColourCodes` now flags the new forms
- [ ] 1.3 Make `e2e`'s `colourSetters` a filter over the same scanner. Add the newly caught forms to `TestSetsColour`, watched failing first. Verify every existing case still holds

## 2. Kitty flags on their own

- [ ] 2.1 Write a `termtest` test for a method that reports the Kitty flags alone, with `modifyOtherKeys` on and Kitty popped. Watch it fail, then add the method
- [ ] 2.2 Make the running check in `TestKeyboardEnhancementsRequestedAndReleased` use it, and show with an overlay that pops only Kitty that the check now fails

## 3. Enter and waits

- [ ] 3.1 Write the end-to-end test that sends Enter as a carriage return, as `design.md` describes. Show it can fail with an overlay that leaves `enter` unbound
- [ ] 3.2 Change the end-to-end waits of 200 milliseconds before reading the screen to `termtest.IdleSettle`. Verify `go test ./e2e/ -count=5` passes

## 4. The README

- [ ] 4.1 Update `README.md`'s overview to say the prompt editor is built, following `AGENTS.md`'s writing rules

## 5. Finish

- [ ] 5.1 Run `make check` and `openspec validate --strict --all`, and verify both pass
