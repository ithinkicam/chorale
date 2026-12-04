## 1. The rule documents

- [ ] 1.1 In `AGENTS.md`, rewrite "Test first, always" as `design.md` describes under "Seen to fail, not written first", and change item 2 of "Things never to do" to "Commit a new or changed test or check without showing it fail". Verify the writing check is clean
- [ ] 1.2 In `AGENTS.md`, rewrite items 1 and 2 of the merge rule under "Pull requests" for the two tiers, as `design.md` describes under "The light tier is narrow", "Follow-up commits" and "Same vendor counts once". Verify the writing check is clean
- [ ] 1.3 In `docs/testing.md`, rewrite "The rule" to match `AGENTS.md`. Verify the writing check is clean
- [ ] 1.4 In `openspec/config.yaml`, change the context's test-first sentence and the first tasks rule, as `design.md` describes. Verify `openspec validate --strict --all` passes
- [ ] 1.5 Verify `make check` passes

## 2. After the merge

- [ ] 2.1 The lead brings `TEAM.md`'s rules 2 and 4 and its "When work is done" section into line, and updates its memory of the team's rules. Verify by reading them back against `AGENTS.md`
