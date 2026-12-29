import { bundle } from "../../playroom/bundle.js";
await bundle(new URL(import.meta.url), ["transport.js","wave.js","takes.js"], "samples");
