import { fileURLToPath } from "node:url";
import { compareRuns, formatReport, readJsonFile } from "./check.js";

const fixture = (name) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url));

async function main() {
  const [cases, reference, candidatePass, candidateRegressed] = await Promise.all([
    readJsonFile(fixture("cases.json"), "cases fixture"),
    readJsonFile(fixture("reference.json"), "reference fixture"),
    readJsonFile(fixture("candidate-pass.json"), "candidate-pass fixture"),
    readJsonFile(fixture("candidate-regressed.json"), "candidate-regressed fixture"),
  ]);

  console.log("=== Demo 1: Passing alternate candidate (voice differences only) ===\n");
  console.log(formatReport(compareRuns({ cases, reference, candidate: candidatePass }), {
    referenceLabel: "reference",
    candidateLabel: "candidate-pass",
  }));

  console.log("\n=== Demo 2: Regressed candidate (hard assertion failures) ===\n");
  console.log(formatReport(compareRuns({ cases, reference, candidate: candidateRegressed }), {
    referenceLabel: "reference",
    candidateLabel: "candidate-regressed",
  }));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
