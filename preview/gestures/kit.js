import { mkdir, readFile, writeFile } from "node:fs/promises";
import { cast } from "../../shared/choir/cast.js";
import { portrait,defaultInks as ink } from "../../shared/choir/portraits.js";
import { themes } from "../../shared/choir/themes.js";

const kit={...cast()[2],hood:"claude",glasses:false};
const css=Object.entries(themes.Midnight).map(([k,v])=>"--"+k+":"+v).join(";");
const template=await readFile("preview/gestures/kit.html","utf8");
await mkdir("artifacts",{recursive:true});
await writeFile("artifacts/kit.html",template.replace("/*palette*/",css)
  .replace("/*sprite*/",()=>JSON.stringify({pixels:portrait(kit),ink,skin:ink.skin[kit.skin]})));
