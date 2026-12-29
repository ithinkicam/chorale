const $=id=>document.getElementById(id);
let takes=makeTakes();
const audio=makeTransport(refresh), tracks=[], files=new Map();
const say=text=>$("note").textContent=text;
// About one clip, so it is said beside that clip and not at the end of the page.
const tell=(t,text)=>t.find(".said").textContent=text;
// Its play has begun or been called off, so any words about waiting go too.
function settle(t){
  if(!t.waking)return;
  clearTimeout(t.waking);
  t.waking=null;
  tell(t,"");
}
function silence(){
  tracks.forEach(settle);
  audio.stopAll();
}
let animation, revision=0;
function paint(t){
  if(t.buffer)drawWave(t.canvas,t.buffer,t.start,t.end,audio.position(t.id),t.color);
}
function tick(){
  animation=null;
  for(const t of tracks)if(audio.position(t.id)!==null)paint(t);
  if(tracks.some(t=>audio.position(t.id)!==null))animation=requestAnimationFrame(tick);
}
function refresh(){
  for(const t of tracks){
    const playing=audio.position(t.id)!==null;
    t.find(".play").textContent=playing?"■ Stop":"▶ Play";
    t.cue.textContent=(playing?"♪ ":"")+t.title;
    t.cue.setAttribute("aria-label",t.title+(playing?", playing":""));
    paint(t);
  }
  if(!animation)tick();
}
function controls(t){
  const el=t.find;
  el("fieldset").disabled=!t.buffer||t.loading;
  el(".open").disabled=t.loading;
  el(".open").textContent=t.buffer?"Replace":"Add audio";
  el(".filename").textContent=t.loading?"Opening…":t.file?.name||"Choose a clip up to 45 seconds";
  el(".open").classList.toggle("first",!t.buffer);
  el(".loop").textContent=t.loop?"✓ Loop on":"↻ Loop off";
  el(".loop").classList.toggle("on",t.loop);
  if(t.buffer){
    for(const key of ["start","end","gain"]){
      const slider=el("."+key);
      slider.max=key==="gain"?1:t.buffer.duration;
      slider.value=t[key];
      const label=key==="gain"?Math.round(t.gain*100)+"%":t[key].toFixed(3)+"s";
      slider.nextElementSibling.textContent=label;
      slider.setAttribute("aria-valuetext",label);
    }
    paint(t);
  }
  const busy=tracks.some(t=>t.loading);
  $("both").disabled=busy||tracks.some(t=>!t.buffer);
  $("cues").hidden=$("both").disabled;
  $("save").disabled=busy||!tracks.some(t=>t.buffer);
  for(const button of $("history").children)button.disabled=busy;
  for(const track of tracks)track.find(".copy").disabled=busy;
}
async function load(t,file){
  if(!file||t.loading)return;
  const pcm=/\.(wav|aiff?)$/i.test(file.name);
  if(file.size>(pcm?12:2)*1024*1024){
    tell(t,"That file is too big. Try up to 2 MB, or 12 MB for WAV or AIFF.");return;
  }
  const held=new Set([...files.values(),...tracks].map(x=>x.buffer).filter(Boolean));
  const bytes=[...held].reduce((n,b)=>n+b.length*b.numberOfChannels*4,0);
  if(bytes>64*1024*1024){tell(t,"This tab is full. Clear takes to free space.");return}
  t.loading=true;
  settle(t);
  tell(t,"");
  audio.stop(t.id);
  controls(t);
  try{
    const buffer=await audio.load(t.id,file);
    if(buffer.duration>45||buffer.numberOfChannels>2){
      audio.assign(t.id,t.buffer??null);
      tell(t,"Try a mono or stereo clip up to 45 seconds.");return;
    }
    const key=++revision;
    Object.assign(t,{buffer,file,revision:key,start:0,end:buffer.duration,gain:.45,loop:false});
    say("Play once, or switch on Loop before playing. Esc stops both.");
  }catch{
    tell(t,"Couldn’t open that recording. Try a short WAV or M4A.");
  }finally{
    t.loading=false;
    controls(t);
  }
}
async function play(t){
  settle(t);
  tell(t,"");
  const waking=t.waking=setTimeout(()=>tell(t,"The sound hasn’t started. Tap Stop all, then Play again."),3000);
  try{await audio.play(t.id,t);if(t.waking===waking)settle(t)}
  catch{silence();tell(t,"Playback didn’t start. Try Play again.")}
}
function edit(t){
  const {id,revision,start,end,gain,loop}=t;
  return {id,revision,start,end,gain,loop};
}
function addTrack(id,title,cue){
  const panel=$("part").content.firstElementChild.cloneNode(true);
  $("pair").append(panel);
  const find=selector=>panel.querySelector(selector);
  panel.setAttribute("aria-label",title);
  find("h2").textContent=title;
  const t={id,find,title,cue,canvas:find("canvas"),color:getComputedStyle(panel).getPropertyValue("--tint").trim()};
  tracks.push(t);
  const pick=find("input[type=file]");
  find(".open").onclick=()=>pick.click();
  pick.onchange=()=>{load(t,pick.files[0]);pick.value=""};
  panel.ondragover=e=>{e.preventDefault();panel.classList.add("over")};
  panel.ondragleave=()=>panel.classList.remove("over");
  panel.ondrop=e=>{
    e.preventDefault();panel.classList.remove("over");
    load(t,e.dataTransfer.files[0]);
  };
  find(".play").onclick=()=>audio.position(id)===null?play(t):audio.stop(id);
  find(".loop").onclick=()=>{
    t.loop=!t.loop;controls(t);
    if(audio.position(id)!==null)play(t);
  };
  find(".copy").onclick=()=>{
    const other=tracks[1-id];
    if(other.file)keep();
    settle(other);
    audio.assign(other.id,t.buffer);
    Object.assign(other,edit(t),{id:1-id,buffer:t.buffer,file:t.file});
    controls(other);
    say("Both sides now use this sound. Trim each separately.");
  };
  for(const key of ["start","end","gain"]){
    find("."+key).oninput=e=>{
      t[key]=Number(e.target.value);
      const gap=Math.min(.01,t.buffer.duration);
      t.start=Math.max(0,Math.min(t.start,t.end-gap));
      t.end=Math.min(t.buffer.duration,Math.max(t.end,t.start+gap));
      controls(t);
    };
    find("."+key).onchange=()=>{if(audio.position(id)!==null)play(t)};
  }
  new ResizeObserver(()=>paint(t)).observe(t.canvas);
}
addTrack(0,"A · Call",$("call"));addTrack(1,"B · Answer",$("answer"));
$("both").onclick=()=>tracks.forEach(play);
$("stop").onclick=silence;
$("call").onclick=()=>play(tracks[0]);
$("answer").onclick=()=>play(tracks[1]);
window.addEventListener("keydown",e=>{
  if(e.key==="Escape")silence();
  if(e.metaKey||e.ctrlKey||e.altKey||e.repeat||$("cues").hidden)return;
  if(e.key.toLowerCase()==="a")$("call").click();
  if(e.key.toLowerCase()==="b")$("answer").click();
});
window.addEventListener("pagehide",silence);
document.addEventListener("visibilitychange",()=>{if(document.hidden)silence()});
$("save").onclick=keep;
function keep(){
  for(const t of tracks)if(t.buffer)files.set(t.revision,{file:t.file,buffer:t.buffer});
  const snapshot=takes.save("Take "+(takes.all().length+1),tracks.filter(t=>t.buffer).map(edit));
  const button=document.createElement("button");
  button.textContent=snapshot.label;
  button.onclick=()=>{
    const current=tracks.filter(t=>t.buffer).map(edit);
    const added=current.length&&!takes.like(current)?keep():null;
    silence();
    for(const t of tracks){
      const slot=snapshot.slots.find(s=>s.id===t.id);
      const source=slot?files.get(slot.revision):{buffer:null,file:null};
      audio.assign(t.id,source.buffer);
      Object.assign(t,slot,source);
      if(!slot)t.canvas.width=t.canvas.width;
      tell(t,"");
      controls(t);
    }
    say(snapshot.label+" is back."+(added?" What you had is kept as "+added.label+".":""));
  };
  $("history").prepend(button);
  $("clear").hidden=false;
  say(snapshot.label+" kept until you leave this page. Tap it to recall.");
  return snapshot;
}

$("clear").onclick=()=>{
  if($("clear").textContent!=="Confirm clear"){
    $("clear").textContent="Confirm clear";
    setTimeout(()=>{$("clear").textContent="Clear takes"},3500);
    return;
  }
  files.clear();takes=makeTakes();$("history").replaceChildren();
  $("clear").hidden=true;$("clear").textContent="Clear takes";
  say("Takes cleared. Your two sounds stay on the table.");
};
