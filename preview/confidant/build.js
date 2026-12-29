import { bundle } from "../../playroom/bundle.js";

await bundle(
  new URL(import.meta.url),
  ["../../shared/choir/portraits.js", "../just-words/resting.js", "figures.js", "exchange.js"],
  "confidant",
);
