import { bundle } from "../../../playroom/bundle.js";

await bundle(new URL(import.meta.url), ["../../../shared/choir/cast.js", "../../../shared/choir/portraits.js", "together.js"], "together");
