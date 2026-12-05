## 1. The override

- [x] 1.1 Run `npm audit` on `main` and confirm it reports the `tar` advisories. Add `"tar": "8.0.2"` to the overrides in `package.json` and regenerate `package-lock.json` with `npm install --ignore-scripts`. Verify `npm ls tar` shows 8.0.2 under `skills`, `npm audit` reports no vulnerabilities, `npm audit signatures` passes, `tar.x`, with `skills`' exact options, unpacks a test archive and refuses an entry that leaves its folder, and `make specs` and `openspec validate --strict --all` pass
- [x] 1.2 In `docs/repository.md`, replace the paragraph that keeps the `tar` advisories with one describing the override, why it is safe here, to check it again whenever OpenSpec or `skills` changes version, and to take it out once `skills` declares a fixed `tar` itself. Verify the writing check is clean and `make check` passes

## 2. Follow-up

- Dependabot's 17 `tar` alerts show as fixed once the override reaches `main`.
