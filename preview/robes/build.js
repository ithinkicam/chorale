import { bundle } from "../../playroom/bundle.js";

await bundle(new URL(import.meta.url), ["../../shared/choir/cast.js", "../../shared/choir/portraits.js",
  "../../shared/liturgical.js", "../../playroom/singers.js", "wardrobe.js"], "robes");
