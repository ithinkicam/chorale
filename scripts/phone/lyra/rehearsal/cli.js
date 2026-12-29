import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { compareRuns, formatReport, readJsonFile } from "./check.js";

const DEFAULT_CASES_PATH = fileURLToPath(new URL("fixtures/cases.json", import.meta.url));
const USAGE = "Usage: node scripts/phone/lyra/rehearsal/cli.js <reference.json> <candidate.json> [--cases <cases.json>] [--ref-label <name>] [--cand-label <name>] [--json]";

function parseArgs(argv) {
  const positional = [];
  let casesPath = DEFAULT_CASES_PATH;
  let refLabel;
  let candLabel;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--cases" || arg === "--ref-label" || arg === "--cand-label") {
      const value = argv[++i];
      if (!value) throw new Error(`Missing value for ${arg}.`);
      if (arg === "--cases") casesPath = value;
      else if (arg === "--ref-label") refLabel = value;
      else candLabel = value;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  if (positional.length !== 2) {
    throw new Error("Expected exactly two fixture response files: <reference.json> <candidate.json>.");
  }

  const [referencePath, candidatePath] = positional;
  return {
    referencePath,
    candidatePath,
    casesPath,
    json,
    referenceLabel: refLabel ?? basename(referencePath),
    candidateLabel: candLabel ?? basename(candidatePath),
  };
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  try {
    const [cases, reference, candidate] = await Promise.all([
      readJsonFile(options.casesPath, "cases file"),
      readJsonFile(options.referencePath, "reference responses"),
      readJsonFile(options.candidatePath, "candidate responses"),
    ]);
    const result = compareRuns({ cases, reference, candidate });
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatReport(result, {
        referenceLabel: options.referenceLabel,
        candidateLabel: options.candidateLabel,
      }));
    }
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

main();
