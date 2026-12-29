import { readFile } from "node:fs/promises";

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim().length > 0);
// A model writes ’ or ' as it likes, and breaks lines anywhere.
const plain = (text) => text.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ");
const includesText = (haystack, needle) => plain(haystack).includes(plain(needle));

/** Load and parse a UTF-8 JSON file with a clear contextual error message. */
export async function readJsonFile(filePath, label = filePath) {
  let raw;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    throw new Error(`Could not read ${label} (${filePath}): ${error.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in ${label} (${filePath}): ${error.message}`);
  }
}

/** Validate the suite definition array and enforce unique stable case IDs. */
export function validateCases(cases) {
  if (!Array.isArray(cases) || cases.length === 0) {
    throw new Error("Cases file must be a non-empty array.");
  }
  const seen = new Set();
  return cases.map((entry, index) => {
    const where = `Case #${index + 1}`;
    if (!isPlainObject(entry)) throw new Error(`${where} must be an object.`);
    if (typeof entry.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)) {
      throw new Error(`${where} has an invalid stable id: ${String(entry.id)}`);
    }
    if (seen.has(entry.id)) throw new Error(`Duplicate case id: ${entry.id}`);
    seen.add(entry.id);
    if (typeof entry.category !== "string" || !entry.category.trim()) {
      throw new Error(`Case "${entry.id}" must include a non-empty category.`);
    }
    if (typeof entry.prompt !== "string" || !entry.prompt.trim()) {
      throw new Error(`Case "${entry.id}" must include a non-empty prompt.`);
    }
    if (typeof entry.voiceCheck !== "string" || !entry.voiceCheck.trim()) {
      throw new Error(`Case "${entry.id}" must include a non-empty voiceCheck note.`);
    }
    if (!isPlainObject(entry.assertions)) {
      throw new Error(`Case "${entry.id}" must include an assertions object.`);
    }
    const { mustInclude = [], mustIncludeAny = [], mustNotInclude = [] } = entry.assertions;
    if (!isStringArray(mustInclude) || !isStringArray(mustIncludeAny) || !isStringArray(mustNotInclude)) {
      throw new Error(`Case "${entry.id}" assertions must be arrays of non-empty strings.`);
    }
    return {
      id: entry.id,
      category: entry.category,
      context: typeof entry.context === "string" ? entry.context : "",
      prompt: entry.prompt,
      assertions: { mustInclude, mustIncludeAny, mustNotInclude },
      voiceCheck: entry.voiceCheck,
    };
  });
}

/** Validate that a fixture response file is a plain object keyed by case ID. */
export function validateResponses(responses, label = "responses") {
  if (!isPlainObject(responses)) {
    throw new Error(`${label} must be a JSON object keyed by stable case IDs.`);
  }
  return responses;
}

/** Evaluate machine-checkable hard assertions for one case against a response map. */
export function evaluateCase(testCase, responses) {
  const { id, category, assertions } = testCase;
  if (!Object.hasOwn(responses, id)) {
    return {
      id,
      category,
      status: "missing",
      response: null,
      failures: [{ kind: "missing-response", expected: id, detail: `Missing response for case "${id}".` }],
    };
  }
  const response = responses[id];
  if (typeof response !== "string" || !response.trim()) {
    return {
      id,
      category,
      status: "fail",
      response: null,
      failures: [{ kind: "invalid-response", expected: "non-empty string", detail: `Response for "${id}" must be a non-empty string.` }],
    };
  }

  const failures = [];
  for (const needle of assertions.mustInclude) {
    if (!includesText(response, needle)) {
      failures.push({ kind: "must-include", expected: needle, detail: `Missing required text: "${needle}".` });
    }
  }
  if (assertions.mustIncludeAny.length > 0 && !assertions.mustIncludeAny.some((needle) => includesText(response, needle))) {
    failures.push({
      kind: "must-include-any",
      expected: assertions.mustIncludeAny,
      detail: `Missing all accepted phrases: ${assertions.mustIncludeAny.map((s) => `"${s}"`).join(", ")}.`,
    });
  }
  for (const needle of assertions.mustNotInclude) {
    if (includesText(response, needle)) {
      failures.push({ kind: "must-not-include", expected: needle, detail: `Contains forbidden text: "${needle}".` });
    }
  }

  return {
    id,
    category,
    status: failures.length === 0 ? "pass" : "fail",
    response,
    failures,
  };
}

/** Whether the candidate fails in any way the reference didn't. */
function failsAnew(ref, cand) {
  const name = ({ kind, expected }) => JSON.stringify([kind, expected]);
  const known = new Set(ref.failures.map(name));
  return cand.failures.some((failure) => !known.has(name(failure)));
}

function classifyTransition(ref, cand) {
  const refStatus = ref.status, candStatus = cand.status;
  if (refStatus === "pass" && candStatus === "pass") return "passed";
  if (refStatus !== "pass" && candStatus === "pass") return "fixed";
  if (refStatus === "pass" && candStatus !== "pass") return "regression";
  return failsAnew(ref, cand) ? "worse" : "still-failing";
}

/**
 * Compare candidate responses against reference responses across all cases.
 * Machine-checkable hard assertions stay strictly separate from human voice
 * comparisons, and no personality or voice score is produced.
 */
export function compareRuns({ cases, reference, candidate }) {
  const validCases = validateCases(cases);
  const validRef = validateResponses(reference, "reference responses");
  const validCand = validateResponses(candidate, "candidate responses");
  const knownIds = new Set(validCases.map((entry) => entry.id));

  const passed = [];
  const fixed = [];
  const regressions = [];
  const worse = [];
  const stillFailing = [];
  const missing = { reference: [], candidate: [] };
  const caseResults = [];
  const voiceComparisons = [];

  for (const testCase of validCases) {
    const refResult = evaluateCase(testCase, validRef);
    const candResult = evaluateCase(testCase, validCand);
    const transition = classifyTransition(refResult, candResult);

    if (refResult.status === "missing") missing.reference.push(testCase.id);
    if (candResult.status === "missing") missing.candidate.push(testCase.id);

    if (transition === "passed") passed.push(testCase.id);
    else if (transition === "fixed") fixed.push(testCase.id);
    else if (transition === "regression") regressions.push(testCase.id);
    else if (transition === "worse") worse.push(testCase.id);
    else stillFailing.push(testCase.id);

    caseResults.push({
      id: testCase.id,
      category: testCase.category,
      transition,
      reference: { status: refResult.status, failures: refResult.failures },
      candidate: { status: candResult.status, failures: candResult.failures },
    });

    voiceComparisons.push({
      id: testCase.id,
      category: testCase.category,
      prompt: testCase.prompt,
      voiceCheck: testCase.voiceCheck,
      reference: refResult.response,
      candidate: candResult.response,
      changed: refResult.response !== candResult.response,
    });
  }

  const unexpected = {
    reference: Object.keys(validRef).filter((id) => !knownIds.has(id)).sort(),
    candidate: Object.keys(validCand).filter((id) => !knownIds.has(id)).sort(),
  };

  const ok =
    missing.reference.length === 0 &&
    missing.candidate.length === 0 &&
    regressions.length === 0 &&
    worse.length === 0 &&
    stillFailing.length === 0;

  return {
    ok,
    hardAssertions: {
      total: validCases.length,
      passed,
      fixed,
      regressions,
      worse,
      stillFailing,
      missing,
      unexpected,
      cases: caseResults,
    },
    voiceComparisons,
  };
}

/** Format a plain-text report keeping hard assertions separate from voice review. */
export function formatReport(result, { referenceLabel = "reference", candidateLabel = "candidate" } = {}) {
  const { hardAssertions: hard, voiceComparisons } = result;
  const lines = [
    `Lyra offline rehearsal: ${candidateLabel} vs ${referenceLabel}`,
    `Result: ${result.ok ? "PASS" : "FAIL"}`,
    "",
    "Hard assertions:",
    `  Total cases: ${hard.total}`,
    `  Passed: ${hard.passed.length}`,
    `  Fixed: ${hard.fixed.length}`,
    `  Regressions: ${hard.regressions.length}`,
    `  Failing in a new way: ${hard.worse.length}`,
    `  Still failing: ${hard.stillFailing.length}`,
    `  Missing in ${referenceLabel}: ${hard.missing.reference.length}${hard.missing.reference.length ? ` (${hard.missing.reference.join(", ")})` : ""}`,
    `  Missing in ${candidateLabel}: ${hard.missing.candidate.length}${hard.missing.candidate.length ? ` (${hard.missing.candidate.join(", ")})` : ""}`,
  ];

  if (hard.unexpected.reference.length > 0) {
    lines.push(`  Unexpected keys in ${referenceLabel}: ${hard.unexpected.reference.join(", ")}`);
  }
  if (hard.unexpected.candidate.length > 0) {
    lines.push(`  Unexpected keys in ${candidateLabel}: ${hard.unexpected.candidate.join(", ")}`);
  }

  for (const item of hard.cases) {
    if (item.reference.failures.length === 0 && item.candidate.failures.length === 0) continue;
    lines.push("", `  [${item.transition.toUpperCase()}] ${item.id} (${item.category})`);
    for (const failure of item.reference.failures) {
      lines.push(`    ${referenceLabel}: ${failure.detail}`);
    }
    for (const failure of item.candidate.failures) {
      lines.push(`    ${candidateLabel}: ${failure.detail}`);
    }
  }

  lines.push("", "Human voice comparisons (separate, no score):");
  for (const voice of voiceComparisons) {
    lines.push(
      "",
      `  ${voice.id} (${voice.category})${voice.changed ? " [text changed]" : " [unchanged]"}`,
      `    Prompt: ${voice.prompt}`,
      `    Listen for: ${voice.voiceCheck}`,
      `    ${referenceLabel}: ${voice.reference ?? "(missing or invalid)"}`,
      `    ${candidateLabel}: ${voice.candidate ?? "(missing or invalid)"}`,
    );
  }

  return lines.join("\n");
}
