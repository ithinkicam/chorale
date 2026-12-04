## 1. The rule documents

- [ ] 1.1 In `AGENTS.md`, rewrite "Test first, always" as `design.md` describes under "Failing on an assertion" and "The order follows scenario names", and change item 2 of "Things never to do" to "Commit a new or changed test or check without showing it fail on an assertion". Verify by reading it back against the writing rules in `AGENTS.md`.
- [ ] 1.2 In `AGENTS.md`, rewrite the merge rule under "Pull requests" for the two tiers, as `design.md` describes under "The light tier is an allow-list", "Follow-up commits" and "Same vendor counts once". Add to "All work goes through OpenSpec" that a change to allow-listed documents alone needs no OpenSpec change. Verify by reading it back.
- [ ] 1.3 In `docs/testing.md`, rewrite "The rule" to match `AGENTS.md`. Verify by reading it back.
- [ ] 1.4 In `openspec/config.yaml`, change the context's test-first sentence, the first tasks rule and the apply guidance's red, green, refactor line, as `design.md` describes. Verify `openspec validate --strict --all` passes.
- [ ] 1.5 Bring the other statements of the rules into line. In `docs/repository.md`, rewrite the merge sentence under "Merging". In `CONTRIBUTING.md`, rewrite the sentence that all work starts as an OpenSpec change and the test-first sentence. In `docs/plan.md`, rewrite the process paragraph. In `README.md` and `docs/getting-started.md`, replace each sentence that restates a rule, including the test-first sentences and "All work starts as an OpenSpec change", with a pointer to `AGENTS.md`. Verify by reading each named place back against `AGENTS.md`, and by a search of the repo outside `openspec/changes/archive/` for "test first", "test-first", "red, green", "two agreeing", "two reviews", "All work starts" and "Every piece of work" that finds nothing contradicting `AGENTS.md`.
- [ ] 1.6 Verify `make check` passes.

## 2. At the merge

- The lead brings `TEAM.md`'s rules 2, 4 and 5 and its "When work is done" section into line as soon as the pull request merges, before briefing any agent, and updates its memory of the team's rules.
