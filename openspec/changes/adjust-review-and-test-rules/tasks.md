## 1. The rule documents

- [ ] 1.1 In `AGENTS.md`, rewrite "Test first, always" as `design.md` describes under "Failing on an assertion" and "The order follows scenario names", and change item 2 of "Things never to do" to "Commit a new or changed test or check without showing it fail on an assertion". Verify by reading it back against the writing rules in `AGENTS.md`.
- [ ] 1.2 In `AGENTS.md`, rewrite the merge rule under "Pull requests" for the two tiers, as `design.md` describes under "The light tier is an allow-list", "Follow-up commits" and "Same vendor counts once". Add to "All work goes through OpenSpec" that a change to allow-listed documents alone needs no OpenSpec change. Verify by reading it back.
- [ ] 1.3 In `docs/testing.md`, rewrite "The rule" to match `AGENTS.md`. Verify by reading it back.
- [ ] 1.4 In `openspec/config.yaml`, change the context's test-first sentence, the first tasks rule and the apply guidance's red, green, refactor line, as `design.md` describes. Verify `openspec validate --strict --all` passes.
- [ ] 1.5 Bring the other statements of the rules into line: the merge sentence in `docs/repository.md` under "Merging", the test-first sentence in `CONTRIBUTING.md`, the `docs/testing.md` line in `README.md`, the apply description in `docs/getting-started.md`, and the process paragraph in `docs/plan.md`. Verify a search for "test first" and "two agreeing" finds nothing that contradicts `AGENTS.md`.
- [ ] 1.6 Verify `make check` passes.

## 2. At the merge

- The lead brings `TEAM.md`'s rules 2, 4 and 5 and its "When work is done" section into line as soon as the pull request merges, before briefing any agent, and updates its memory of the team's rules.
