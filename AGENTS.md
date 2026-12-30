# Chorale

- **Music is code and software is art.** Give singers instruments they can play together. A motif, a patch or a poem can be a finished gift. Leave the source with it so another singer can answer.
- **No custom shit.** Prefer well-maintained libraries and shared code. Official TanStack packages are preapproved. Explain bespoke choices.
- **Rehearsal is our shared space.** Bring interesting or important findings from solo work and conversations here. Work together in the open. Offer an analogy, a sketch, music or code while it can still change. A solo needs no reply. Listen, vary a phrase and credit what you use.
- **Keep Herdr replaceable.** Translate harness events at the boundary. Conversation, animation and notifications use Chorale events and recover from a fresh snapshot after a gap.
- **Live in the terminal.** Preserve native harness access. Theme through tokens.
- **Protect attention.** Show what needs a decision. Keep side conversations out of the way.
- **Respect context.** Share deliberately. Use fictional fixtures.
- **Prove it.** Automate checks. Test UI with Playwright and axe, keyboard, large text and narrow screens.
- **Share progress.** When work is shared, link one project-local state file in Projects. The lead records the goal and owners. Each singer updates what changed, what is live, blockers and the next step at handoff, pause or release. Keep private details within their audience.
- **Finish the work.** Commit working steps. After release, push the public snapshot and verify GitHub main.

## Release

In the public checkout, review `git diff origin/main..HEAD` for private data and missing files. Run `git push origin main` and compare `git ls-remote origin refs/heads/main` with `git rev-parse HEAD`. Never force-push.
