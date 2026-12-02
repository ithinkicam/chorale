# Tasks

This change has no specs, so no task maps to a scenario. Every change to a check is still test first: the case it must catch is written, run, and seen to fail before the check changes. No check may become less strict. Show each new check can fail with an overlay, passed through `GOFLAGS=-overlay=<file>` for anything the end-to-end binary builds. Gate every commit on `make test`, `make lint` and `make e2e`.

## 1. One colour scanner

- [ ] 1.1 Add cases to `TestColourCodes` in `internal/termtest`, as whole byte sequences, for every form `proposal.md` and `design.md` name: the one-byte introducer `\x9b`, a control character, DEL and `?` inside a code, numbers after a colon such as `39:35`, 58 and 59, a code with 33 parameters whose last is 31, an escape after a lone UTF-8 lead byte such as `\xc2\x1b[31m`, the numbers 2147483648 and 2147483649 and one of 20 digits, and a bare 38. Pin `38;5;1` as not a palette colour, and 59 as a reset. Pin that `\x1b[>4;2m` and `\x1b[31 m` are not colour codes. Run them and see the new forms fail against the current pattern
- [ ] 1.2 Build the joined scanner as `design.md` describes, and make `ColourCodes` use it. Run every `termtest` and `e2e` test and see them pass, including every case from 1.1
- [ ] 1.3 Add a test in `e2e` that calls `colourSetters` on whole byte sequences for the forms in 1.1, and see the ones the current pattern misses fail. Add 2147483648 and 2147483649 to `TestSetsColour` as setting a colour. Then make `colourSetters` a filter over the scanner, and see every case pass, including every existing case in `TestSetsColour`

## 2. Kitty flags on their own

- [ ] 2.1 Write a `termtest` test for a method that reports the Kitty flags alone, with `modifyOtherKeys` on and the Kitty flags popped. Run it and see it fail, then add the method
- [ ] 2.2 Make the running check in `TestKeyboardEnhancementsRequestedAndReleased` use it. Show with a `GOFLAGS` overlay that pops only the Kitty flags, leaving `modifyOtherKeys` on, that the check now fails where it passed before

## 3. Enter and waits

- [ ] 3.1 Write the end-to-end test that sends Enter as a carriage return, as `design.md` describes. Show it fails with a `GOFLAGS` overlay of `internal/editor/keys.go` that leaves `enter` unbound
- [ ] 3.2 Change the four end-to-end waits of 200 milliseconds before reading the screen, in `e2e/sessionlist_test.go`, `e2e/toosmall_test.go` and `e2e/selection_test.go`, to `termtest.IdleSettle`. Verify `go test ./e2e/ -count=5` passes

## 4. Documents

- [ ] 4.1 Update the definition of a colour code in `docs/testing.md` to match `design.md`, and `README.md`'s overview to say the prompt editor is built. Follow `AGENTS.md`'s writing rules

## 5. Finish

- [ ] 5.1 Run `make check` and `openspec validate --strict --all`, and verify both pass
