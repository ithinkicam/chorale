import { execFileSync } from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporary } from "../tests/tidy/temporary.js";

// Materialize both disclosure states in Herdr's hidden checker, without a live terminal.
const dir = temporary("chorale-chat");
for (const name of ["messages", "reading", "links", "follow", "attachments", "pictures", "tables", "diagrams"])
  copyFileSync(
    new URL("../native/composer/" + name + ".js", import.meta.url),
    join(dir, name + ".js"),
  );
for (const name of ["notes", "stops", "people", "terms", "cast", "names"])
  copyFileSync(
    new URL("../shared/choir/" + name + ".js", import.meta.url),
    join(dir, name + ".js"),
  );
for (const file of ["native/aloud/speaker.js", "native/aloud/replies.js", "vendor/marked/marked.umd.js"])
  copyFileSync(new URL("../" + file, import.meta.url), join(dir, file.split("/").at(-1)));
for (const name of ["aloud", "blocks", "emoji", "math", "plainer", "queue"])
  copyFileSync(
    new URL("../shared/conversation/" + name + ".js", import.meta.url),
    join(dir, name + ".js"),
  );
writeFileSync(join(dir, "mod.json"), JSON.stringify({ place: "none" }));
writeFileSync(
  join(dir, "main.js"),
  `
import {View} from "gpui-kit";
import {ScrollHandle} from "gpui-base";
import {messages} from "./messages.js";
import {thumbnail} from "./attachments.js";
const sentPaths=[1,2,3].map((n)=>"/T/chorale-images/0a1b2c3d-0000-4000-8000-00000000000"+n+".png");
export default class Example extends View {
 init(){this.scroll=ScrollHandle.new()}
 render(){
   const step={name:"check",description:"Checking the pantry inventory for Saturday dinner",duration:1240,status:"Returned"};
   const items=[
     {role:"you",text:"What can I make ahead?"},
     {role:"you",text:"Look\\n\\nPlease view the attached local images:\\n"+sentPaths.join("\\n")},
     {role:"steps",steps:[step]},
     {role:"agent",text:"**Beans** and a [recipe](https://example.test)."},
     {role:"steps",steps:[step,{name:"read",result:"Not run"}]},
     {role:"note",from:"t7 review",text:"The pantry list is **ready**."},
     {role:"image",path:null},
     {role:"image",path:"/drawn/waiting.png"},
     {role:"image",path:"/drawn/refused.png"},
     {role:"image",path:"/drawn/supper.png"},
     {role:"agent",text:"Before\\n\\n| Dish | Serves |\\n|---|---|\\n| [Soup](https://example.test) | 4 |\\n| Pie | |\\n\\n\\\`\\\`\\\`text\\n a\\n\\n |\\n\\\`\\\`\\\`"},
     {role:"agent",text:"\\\`\\\`\\\`mermaid\\ngraph TD\\n A --> B\\n\\\`\\\`\\\`\\nThen\\n\\\`\\\`\\\`mermaid\\nwaiting\\n\\\`\\\`\\\`"},
     {role:"agent",text:"Dress the salad.[^1] <kbd>Now</kbd>\\n\\n[^1]: Just before serving."},
     {role:"agent",text:"Bake for \$x^2\$ minutes, at \$5 a loaf."},
     {role:"stop",when:"4:23 PM",until:Date.now()+3600000}
   ];
   if(sentPaths.some((path)=>!thumbnail(path)))throw Error("Not a sent image");
   return messages({id:1,expanded:new Set([4]),diagrams:new Map([["graph TD\\n A --> B",{file:"d.png",width:200,height:90,at:0}]]),pictures:new Map([[sentPaths[0],{file:"sent.png",ratio:1.5,at:0}],[sentPaths[1],{file:null,at:0}],["/drawn/refused.png",{file:null,at:0}],["/drawn/supper.png",{file:"supper.png",ratio:1.5,at:0}]]),history:{path:"/demo",items},scroll:this.scroll,target:{address:"demo",tab:"test",app:"codex"}},{name:"June",hood:"codex",index:1},{seats:{t7:{name:"Wren"}}});
 }
}`,
);
execFileSync("herdr-app", ["check", dir], { stdio: "inherit", timeout: 20000 });
