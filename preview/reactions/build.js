import { bundle } from "../../playroom/bundle.js";

await bundle(new URL(import.meta.url), ["marks.js"], "reactions");
