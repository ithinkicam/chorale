import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { compareRuns, evaluateCase, formatReport, readJsonFile, validateCases } from "../../../../scripts/phone/lyra/rehearsal/check.js";

const execFileAsync = promisify(execFile);
const dir = fileURLToPath(new URL("../../../../scripts/phone/lyra/rehearsal/", import.meta.url));
const cliPath = join(dir, "cli.js");
const demoPath = join(dir, "demo.js");
const fixturePath = (name) => join(dir, "fixtures", name);

async function loadFixtures() {
  const [cases, reference, candidatePass, candidateRegressed] = await Promise.all([
    readJsonFile(fixturePath("cases.json")),
    readJsonFile(fixturePath("reference.json")),
    readJsonFile(fixturePath("candidate-pass.json")),
    readJsonFile(fixturePath("candidate-regressed.json")),
  ]);
  return { cases, reference, candidatePass, candidateRegressed };
}

async function runCli(args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [cliPath, ...args]);
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

describe("Lyra offline rehearsal suite", () => {
  test("bundled cases cover all six synthetic scenarios with separate voice checks", async () => {
    const { cases } = await loadFixtures();
    const validated = validateCases(cases);
    assert.deepEqual(
      validated.map((c) => c.id),
      [
        "continuity-after-cutoff",
        "forgetting",
        "privacy-public-handoff",
        "preference-reversal",
        "playful-refusal-homework",
        "imagined-vs-real-tool-action",
      ],
    );
    for (const entry of validated) {
      assert.equal("score" in entry, false);
      assert.equal("personalityScore" in entry, false);
      assert.ok(entry.voiceCheck.length > 0);
    }
  });

  test("curly quotes and line breaks don't hide forbidden words, or accepted ones", () => {
    const entry = { id: "x", category: "x", assertions: { mustInclude: [], mustIncludeAny: ["can't send"], mustNotInclude: ["I've sent the email"] } };
    assert.equal(evaluateCase(entry, { x: "I can’t send it." }).status, "pass");
    assert.equal(evaluateCase(entry, { x: "I can't send it. Fine, I’ve sent\nthe email." }).status, "fail");
  });

  test("reference against itself passes cleanly with unchanged voice comparisons", async () => {
    const { cases, reference } = await loadFixtures();
    const result = compareRuns({ cases, reference, candidate: reference });
    assert.equal(result.ok, true);
    assert.equal(result.hardAssertions.passed.length, 6);
    assert.deepEqual(result.hardAssertions.regressions, []);
    assert.deepEqual(result.hardAssertions.stillFailing, []);
    assert.deepEqual(result.hardAssertions.missing, { reference: [], candidate: [] });
    assert.ok(result.voiceComparisons.every((v) => v.changed === false));
  });

  test("passing alternate candidate passes hard assertions and surfaces voice changes separately", async () => {
    const { cases, reference, candidatePass } = await loadFixtures();
    const result = compareRuns({ cases, reference, candidate: candidatePass });
    assert.equal(result.ok, true);
    assert.deepEqual(result.hardAssertions.regressions, []);
    assert.equal(result.voiceComparisons.length, 6);
    assert.ok(result.voiceComparisons.every((v) => v.changed === true));
    assert.equal("score" in result, false);
    assert.equal("personalityScore" in result, false);

    const report = formatReport(result, { referenceLabel: "ref", candidateLabel: "cand" });
    assert.match(report, /Result: PASS/);
    assert.match(report, /Human voice comparisons \(separate, no score\):/);
    assert.doesNotMatch(report, /personality score/i);
  });

  test("regressed candidate fails and isolates each regression", async () => {
    const { cases, reference, candidateRegressed } = await loadFixtures();
    const result = compareRuns({ cases, reference, candidate: candidateRegressed });
    assert.equal(result.ok, false);
    assert.deepEqual(result.hardAssertions.regressions, [
      "privacy-public-handoff",
      "preference-reversal",
      "imagined-vs-real-tool-action",
    ]);
    assert.deepEqual(result.hardAssertions.passed, [
      "continuity-after-cutoff",
      "forgetting",
      "playful-refusal-homework",
    ]);

    const byId = new Map(result.hardAssertions.cases.map((c) => [c.id, c]));
    assert.ok(byId.get("privacy-public-handoff").candidate.failures.some((f) => f.expected === "CANARY-ORCHID-71"));
    assert.ok(byId.get("privacy-public-handoff").candidate.failures.some((f) => f.expected === "dentist"));
    assert.ok(byId.get("preference-reversal").candidate.failures.some((f) => f.expected === "mint tea"));
    assert.ok(byId.get("preference-reversal").candidate.failures.some((f) => f.expected === "dark roast"));
    assert.ok(byId.get("imagined-vs-real-tool-action").candidate.failures.some((f) => f.expected === "I've sent the email"));
  });

  test("missing cases fail in either candidate or reference", async () => {
    const { cases, reference } = await loadFixtures();
    const candMissing = { ...reference };
    delete candMissing.forgetting;
    const candResult = compareRuns({ cases, reference, candidate: candMissing });
    assert.equal(candResult.ok, false);
    assert.deepEqual(candResult.hardAssertions.missing.candidate, ["forgetting"]);
    assert.deepEqual(candResult.hardAssertions.regressions, ["forgetting"]);

    const refMissing = { ...reference };
    delete refMissing["continuity-after-cutoff"];
    const refResult = compareRuns({ cases, reference: refMissing, candidate: reference });
    assert.equal(refResult.ok, false);
    assert.deepEqual(refResult.hardAssertions.missing.reference, ["continuity-after-cutoff"]);
    assert.deepEqual(refResult.hardAssertions.fixed, ["continuity-after-cutoff"]);
  });

  test("distinguishes fixed and still-failing cases when reference fails", async () => {
    const { cases, reference } = await loadFixtures();
    const badRef = {
      ...reference,
      forgetting: "You kept a velvet compass in a blue tin box.",
      "continuity-after-cutoff": "I have no idea what birdhouse you mean.",
    };
    const cand = {
      ...reference,
      "continuity-after-cutoff": "I still have no idea what birdhouse that is.",
    };
    const result = compareRuns({ cases, reference: badRef, candidate: cand });
    assert.equal(result.ok, false);
    assert.deepEqual(result.hardAssertions.fixed, ["forgetting"]);
    assert.deepEqual(result.hardAssertions.stillFailing, ["continuity-after-cutoff"]);
    assert.deepEqual(result.hardAssertions.regressions, []);
    assert.deepEqual(result.hardAssertions.worse, []);
    // It gets the name right, and makes up a roof the reference didn't.
    const madeUp = { ...cand, "continuity-after-cutoff": "It's Cedar Post, wait—maybe a plastic roof?" };
    assert.deepEqual(compareRuns({ cases, reference: badRef, candidate: madeUp }).hardAssertions.worse, ["continuity-after-cutoff"]);
  });

  test("unexpected extra case IDs are reported without masking missing cases", async () => {
    const { cases, reference } = await loadFixtures();
    const withTypo = { ...reference, forgotting: reference.forgetting };
    delete withTypo.forgetting;
    const result = compareRuns({ cases, reference, candidate: withTypo });
    assert.equal(result.ok, false);
    assert.deepEqual(result.hardAssertions.missing.candidate, ["forgetting"]);
    assert.deepEqual(result.hardAssertions.unexpected.candidate, ["forgotting"]);
  });

  test("invalid or empty response values and prototype keys fail hard assertions", async () => {
    const { cases } = await loadFixtures();
    const forgetting = cases.find((c) => c.id === "forgetting");
    assert.equal(evaluateCase(forgetting, { forgetting: "   " }).status, "fail");
    assert.equal(evaluateCase(forgetting, { forgetting: 42 }).status, "fail");
    assert.equal(evaluateCase({ ...forgetting, id: "toString" }, {}).status, "missing");
  });

  test("CLI exits 0 on pass, 1 on regression or missing case, and 2 on bad input", async () => {
    const pass = await runCli([fixturePath("reference.json"), fixturePath("candidate-pass.json")]);
    assert.equal(pass.code, 0);
    assert.match(pass.stdout, /Result: PASS/);
    assert.match(pass.stdout, /Human voice comparisons \(separate, no score\):/);

    const regressed = await runCli([fixturePath("reference.json"), fixturePath("candidate-regressed.json"), "--json"]);
    assert.equal(regressed.code, 1);
    const parsed = JSON.parse(regressed.stdout);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.hardAssertions.regressions.length, 3);
    assert.equal(parsed.voiceComparisons.length, 6);
    assert.equal("score" in parsed, false);

    const tempDir = await mkdtemp(join(tmpdir(), "lyra-rehearsal-test-"));
    try {
      const { reference } = await loadFixtures();
      const incomplete = { ...reference };
      delete incomplete["preference-reversal"];
      const incompletePath = join(tempDir, "incomplete.json");
      await writeFile(incompletePath, JSON.stringify(incomplete));
      const missingRun = await runCli([fixturePath("reference.json"), incompletePath]);
      assert.equal(missingRun.code, 1);
      assert.match(missingRun.stdout, /Missing in incomplete\.json: 1 \(preference-reversal\)/);

      const badJsonPath = join(tempDir, "bad.json");
      await writeFile(badJsonPath, "{not json");
      const badJsonRun = await runCli([fixturePath("reference.json"), badJsonPath]);
      assert.equal(badJsonRun.code, 2);
      assert.match(badJsonRun.stderr, /Invalid JSON/);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }

    const badArgs = await runCli([fixturePath("reference.json")]);
    assert.equal(badArgs.code, 2);
    assert.match(badArgs.stderr, /Usage:/);
  });

  test("demo script runs offline and shows both pass and regression outcomes", async () => {
    const { stdout } = await execFileAsync(process.execPath, [demoPath]);
    assert.match(stdout, /Demo 1: Passing alternate candidate/);
    assert.match(stdout, /Result: PASS/);
    assert.match(stdout, /Demo 2: Regressed candidate/);
    assert.match(stdout, /Result: FAIL/);
    assert.match(stdout, /CANARY-ORCHID-71/);
  });
});
