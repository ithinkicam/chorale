import { bundle } from "../../playroom/bundle.js";

await bundle(new URL(import.meta.url), ["../../shared/choir/portraits.js", "../../playroom/drawn/keepsakes.js", "marlow.js"], "familiar");
