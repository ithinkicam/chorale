import { bundle } from "../../playroom/bundle.js";

await bundle(new URL(import.meta.url), ["news.js", "sound.js", ["../../mobile/aloud.js", "reader"]], "new-reply");
