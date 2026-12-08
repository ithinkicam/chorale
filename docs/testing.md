# Chorale: testing

This is the standard every change follows. Layers 1 to 5, the scenario check and `make check` exist. Layer 6 arrives with `chorale-listen` in milestone 2.

## The rule

Every new or changed test or check is seen to fail, for the reason you expect, before it is committed. The failure must be an assertion or the check's own failure message, never a build or compile error, and the failing output goes in the commit message.

A test named after a spec scenario is test first, including the interface. For each scenario:

1. Write a test that describes it, with the smallest stub that lets it compile.
2. Run the test and watch it fail on its assertion, for the reason you expect.
3. Write the smallest code that makes it pass.
4. Tidy the code with the test still passing.

Any other test may be written in the same step as its code. When the code already exists, whether the test is named after a scenario or not, show the test failing against a broken copy instead: through `go test -overlay`, or `GOFLAGS=-overlay=...` for the end-to-end tests, or, for a check that isn't Go, against a scratch copy outside the repo. Keep the changed files outside the repo.

A change is not done until `make check` passes. Tests are never skipped, disabled or loosened to get a change through. If a test is wrong, fixing it is its own small step, with the reason written in the commit.

`make guard`, the first step of `make check`, enforces this. It reads every commit since `origin/main`, or since the base CI gives it. Adding tests and checks is always fine. A commit that changes or deletes existing lines in a test file, a `testdata/` folder, `e2e/`, `internal/termtest/`, `scripts/`, the `Makefile` or a workflow fails the guard, unless its message ends with a trailer that says why:

```
Test-change: the golden file changed because the header now shows the folder
```

Git reads trailers only from the message's last paragraph, so the `Test-change` line goes in the same block as any `Co-Authored-By` lines, with no blank line between them. A merge commit is checked for the changes of its own that neither parent brings, and a base the guard can't find fails it.

Every commit with a `Test-change` trailer is read in the next audit.

## Where tests come from

Tests come from OpenSpec scenarios. Every `#### Scenario:` in a spec under `openspec/specs/`, or in an open change under `openspec/changes/`, has at least one automated test that passes. The test, or a subtest, is named after the scenario. For example, the scenario "Permission prompt at 60 columns" becomes a test called `TestPermissionPromptAt60Columns`.

`scripts/check-scenarios` checks this. It reads the `go test -json` results that `make test` and `make e2e` write to `bin/`. A name matches a scenario when the two are equal after removing a leading `Test`, keeping only letters and digits, and ignoring case. A scenario counts as covered only when a matching test passed. A skipped test, a failed test, or a golden file on its own doesn't count. Archived changes under `openspec/changes/archive/` are skipped, because their scenarios already live in `openspec/specs/`.

While a change is open, it can remove or rewrite a requirement in `openspec/specs/`, and the old requirement's scenarios may stop passing before the change is archived. So the scenario check skips a main-spec requirement that an open change's delta spec removes, modifies, or renames and modifies, and checks the change's own version instead. It names the requirement exactly, only within the same capability, and prints every skip with the change that causes it. A rename on its own skips nothing, because the scenarios keep their names. A delta that names a requirement the main spec doesn't have is an error, so a stale name can't hide a scenario.

Behaviour lists in `docs/behaviour/` work the same way. Each line such as `- **A long title is cut.** What it means.` is a behaviour Cami approved, and needs a passing test of the same name. Lines under a `## Not built yet` heading are listed but don't fail. When a behaviour's test passes, its line moves, unchanged, into the list above that heading. `make guard` allows that move, but changing or deleting a behaviour line needs a `Test-change` trailer.

A scenario that can only be checked by hand carries this line in its spec, with the reason after it:

```
- **Checked by hand:** <reason>
```

The check lists those scenarios and doesn't fail on them.

## The test layers

There are six layers. Each requirement's design says which layer covers it.

### 1. Unit tests

Plain Go tests for logic with no screen: the client protocol, session state, vocabulary correction, contrast maths, sprite data. They are fast and run on every save.

### 2. Interface snapshot tests

The terminal interface is tested by running the real Bubble Tea program in a test. This uses `teatest` v2 from Charm, `github.com/charmbracelet/x/exp/teatest/v2`, which is experimental and pinned in `go.mod`. The helper `termtest.StartModel` feeds everything the program draws to a terminal emulator and reads back the screen as plain text.

Each test asserts its scenario's THEN clauses on that text directly, such as "the first line starts with ♪ chorale". A golden file of the same plain text records the whole screen as well, but it is never the only check. Golden files are plain text, so they can be read aloud.

Every screen is snapshotted:

1. At 60 columns by 20 rows, the narrowest supported size.
2. At 120 columns by 30 rows, where side panels appear.
3. In every shipped theme.
4. With colour turned off. This snapshot must still show every state in words, which is how the "never colour alone" rule is enforced.

Golden files live next to their tests in `testdata/`, named after the test. They are regenerated only on purpose, with `make golden`, and every change to one is read in the diff like code.

### 3. Interaction tests

Also built on `teatest`, these send key presses and mouse events to the program and check what it does. They cover the prompt editor in particular: a click places the cursor, a drag selects, a double-click selects a word, Shift-click extends, and undo restores. Each test asserts on the rendered screen and on the editor's text and selection.

### 4. Terminal-level tests

Some behaviour only shows up in the raw bytes between Chorale and a real terminal: mouse reporting in SGR mode, key releases through the Kitty keyboard protocol, copying through OSC 52, bracketed paste, Kitty graphics for the sprites, colour codes, terminal modes, and where the cursor ends up. These tests live in `e2e/` and run with `make e2e`.

Each run builds `chorale` fresh from the current code. `termtest.Start` runs it in a pseudo-terminal with a fixed environment: `TERM=xterm-256color`, a UTF-8 locale, a temporary `HOME`, and `NO_COLOR` only when a test asks for it. Everything it writes goes to the terminal emulator `github.com/charmbracelet/x/vt`. The harness reads back the screen, the cursor and every terminal mode. It tracks cursor visibility and keyboard enhancements itself, because `x/vt` keeps cursor visibility per screen and ignores keyboard enhancements.

A colour code is a Select Graphic Rendition sequence that sets or resets a foreground, background or underline colour. Its numbers are read as their digits are written, including those after a colon, and control characters, DEL and marker bytes inside it are skipped, as a terminal skips them. It sets a colour if it holds 30 to 37, 40 to 47, 90 to 97 or 100 to 107, any 38, 48 or 58, any number above 107, or anything that can't be read as a number. It resets one if it holds 39, 49 or 59. Only 30 to 37, 40 to 47, 90 to 97 and 100 to 107 are the terminal's 16 palette colours.

`termtest.ColourCodes` finds these sequences in three ways and counts a sequence any of them finds. A pattern finds the plain form. The `x/ansi` parser, which the emulator uses, finds what the emulator would apply, including the one-byte introducer. A record of each sequence's own bytes finds what a real terminal would apply when a control character interrupts the sequence. Tests with colour off check the raw bytes contain no colour code at all, not even a reset. With colour on, Chorale must send at least one code that sets a colour, and every colour it sets must be a palette colour.

These tests also enforce three accessibility rules:

1. **No motion.** Once the program has written nothing for half a second, it must write zero bytes over the next two seconds. Counting bytes catches a program that clears and redraws the same picture, which comparing screens would miss. The detector is itself tested against a fixture program that redraws on a timer.
2. **Cursor placement.** The real cursor is visible and sits on the focused item or the insertion point. Every screen with a focused item has a test that checks where the cursor is.
3. **A clean exit.** Every terminal mode turned on during a run is off at exit, and the cursor is visible.

### 5. End-to-end tests with a scripted agent

Real agents are slow and unpredictable, so tests use a fake one: a small program that speaks ACP and follows a script, such as "reply with this text, then ask permission to run this command". End-to-end tests start the real service, `chorale serve`, against the fake agent and a fake `claude`, connect to its socket as a client, and check the whole path: starting sessions, prompts, streamed replies, permission requests, cancelling, stopping, and transcripts that survive a restart. The terminal app joins these tests with the session screen.

These tests live in `e2e/` beside the terminal-level tests, and run with `make e2e`. Each run builds `chorale`, the fake agent and the fake `claude` fresh from the current code. Each service test gets its own temporary `HOME` under `/tmp`, short enough for the service's socket path, so the service's folder, socket, log and transcripts are its own.

The fake agent is `internal/fakeagent`, built from `internal/fakeagent/cmd/fakeagent`. Its one argument is the path of a JSON script, which the tests pass with `chorale serve --adapter-arg`. The script says what the agent does at each point: when it is initialized, when a session starts, when the mode is set, and for each prompt in turn. Each point is a list of steps, such as a reply, a tool call, a permission request, a pause, an error, a line on standard error, a child process, or an exit. A prompt can also list the steps it runs once it is cancelled. The step kinds are in `internal/fakeagent/script.go`.

The fake agent writes what happened to the record folder its script names. `agent.json` holds its process identifier, working folder, arguments and environment. `messages.jsonl` holds every ACP message it sent and received, `children.jsonl` the child processes it started, and `answers.jsonl` how its children's attempts to answer a permission request went. Tests read the folder with `fakeagent.ReadRecord`.

The fake `claude` is `internal/fakeclaude`. Each test gets its own copy in its own folder, and the copy reads its script from files beside it. `version.txt` is what it prints for `claude --version`, and `auth_status.json` is what it prints for `claude auth status`, exiting with status 1 when that says the user is logged out. It records each call in `calls.jsonl` in the same folder, with its arguments, working folder and environment, and the environment of its last call in `env.json`.

A small number of smoke tests run against real adapters, starting with Claude Code's. They are run by hand, not in continuous integration, because they need Cami's logins.

### 6. Speech and phone tests

The Swift helper `chorale-listen` has XCTest unit tests for everything except the microphone itself. Accuracy is measured against a small set of Cami's own recordings, which stay on her Mac and are never committed. The iOS companion will have XCUITest interface tests, run at large Dynamic Type sizes.

## Themes

This check arrives with the first fixed-colour theme in milestone 1. Every fixed-colour theme is checked by a test that computes the WCAG contrast ratio of each text colour against its background. Body text must reach 7 to 1. The default theme uses the terminal's own palette, so it is checked against a few named reference palettes instead.

## Commands

```
make build      # build bin/chorale, stamped with the git version
make test       # unit, snapshot and interaction tests
make e2e        # terminal-level and service end-to-end tests
make lint       # golangci-lint version check, gofmt, go vet, golangci-lint and actionlint
make vulncheck  # govulncheck on its fixture, then on Chorale
make golden     # rewrite golden files, on purpose only
make scenarios  # make test and make e2e, then the scenario check
make specs      # openspec validate --strict --all, with OpenSpec from package-lock.json
make check      # all of the above except build and golden
```

`make` pins Go to the release named on the `toolchain` line of `go.mod`. `make lint` fails unless golangci-lint is the version the `Makefile` names. OpenSpec and its dependencies come from `package-lock.json`, through `npm ci`.

`make vulncheck` runs `govulncheck`, which reports known vulnerabilities only in code Chorale actually calls. It first runs on a fixture in `testdata/vulncheck/`, whose local database marks `fmt.Println` as vulnerable, to prove it still finds one. It downloads the Go vulnerability database, so `make check` needs the network. Offline, `make lint test e2e scenarios specs` runs everything else.

Continuous integration runs `make check` on macOS and Linux, on every push to `main` and on every pull request. The workflow is `.github/workflows/check.yml`.
