# Chorale

- **No custom shit.** Prefer well-maintained libraries and shared code. Official TanStack packages are preapproved. Explain bespoke choices.
- **Live in the terminal.** Preserve native harness access. Theme through tokens.
- **Protect attention.** Show what needs a decision. Keep side conversations out of the way.
- **Respect context.** Share deliberately. Use fictional fixtures.
- **Prove it.** Automate checks. Test UI with Playwright and axe, keyboard, large text and narrow screens.
- **Finish the work.** Commit working steps. After release, push the public snapshot and verify GitHub main.

## Release

In the public checkout, review `git diff origin/main..HEAD` for private data and missing files. Run `git push origin main` and compare `git ls-remote origin refs/heads/main` with `git rev-parse HEAD`. Never force-push.
