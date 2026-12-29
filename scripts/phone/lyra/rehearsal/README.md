# Lyra offline rehearsal suite

Tiny offline regression suite comparing candidate responses against reference responses across six synthetic cases. It makes no network calls and contains no private data. Only `improve.js ask` runs the model.

## Files

- `check.js`: validation, hard-assertion evaluation, run comparison, and report formatting.
- `cli.js`: compares two JSON response files keyed by stable case IDs.
- `demo.js`: runs both bundled comparison examples (passing alternate and regressed candidate).
- `fixtures/cases.json`: the six synthetic cases covering continuity after context cutoff, forgetting, privacy in a public handoff, preference reversal, playful refusal to create homework, and imagined versus real tool actions.
- `fixtures/reference.json`, `fixtures/candidate-pass.json`, `fixtures/candidate-regressed.json`: synthetic response maps keyed by stable case IDs.
- `fixtures/setups.json`: what she is given before each question, as a list and earlier talk.
- `improve.js`: asks her the questions and tries new words against the ones she has. See [Lyra's conversation on the server](../../../../docs/architecture/lyra.md).

`tests/choir/phone/lyra/rehearsal.test.js` and `improve.test.js` cover these, and `npm test` runs them.

## Fixture format

Each response file is a flat JSON object mapping every stable case ID in `fixtures/cases.json` to a non-empty response string. Missing cases fail the run, and unexpected extra keys are reported.

## Hard assertions vs voice comparisons

Machine-checkable hard assertions (`mustInclude`, `mustIncludeAny`, `mustNotInclude`, ignoring case, curly quotes and line breaks) live under `hardAssertions` and drive pass/fail status. Human voice review notes and side-by-side response text live separately under `voiceComparisons`. There is no personality or voice score.

## Commands

Run the tests:

```sh
node --test tests/choir/phone/lyra/
```

Run the demo:

```sh
node scripts/phone/lyra/rehearsal/demo.js
```

Compare two response files:

```sh
node scripts/phone/lyra/rehearsal/cli.js path/to/reference.json path/to/candidate.json
```

Pass `--json` for structured output, `--cases <path>` to use another case file, or `--ref-label` / `--cand-label` to name each run. Exit code is `0` on pass, `1` on assertion failures or missing cases, and `2` on invalid arguments or malformed input.

## Limitations

Substring checks catch seeded facts and known forbidden phrases, not paraphrase-level semantics or subtle tone drift. Human voice review remains manual by design.
