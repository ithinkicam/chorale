## 1. The override

- [ ] 1.1 Run `npm audit` on `main` and confirm it reports the `tar` advisories. Add `"tar": "^8.1.2"` to the overrides in `package.json` and regenerate `package-lock.json` with `npm install --ignore-scripts`. Verify `npm ls tar` shows 8.1.2 or later under `skills`, `npm audit` reports no vulnerabilities, `npm audit signatures` passes, `skills`' one call, `tar.x`, still resolves, and `make specs` and `openspec validate --strict --all` pass
- [ ] 1.2 In `docs/repository.md`, replace the paragraph that keeps the `tar` advisories with one describing the override, why it is safe here, and to take it out once an OpenSpec release reaches `tar` 8 itself. Verify the writing check is clean and `make check` passes

## 2. Follow-up

- Dependabot's 17 `tar` alerts show as fixed once the override reaches `main`.
