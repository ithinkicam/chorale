import { bundle } from "../../playroom/bundle.js";

await bundle(new URL(import.meta.url), ["../../shared/choir/portraits.js", "../../playroom/drawn/figure.js"], "cami");
