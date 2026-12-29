const $=id=>document.getElementById(id);
const motion=matchMedia("(prefers-reduced-motion: reduce)");
let frame=0,playing=false,timer;
const settings=()=>({
  rig:$("rig").checked,pose:$("pose").selectedIndex,prop:$("prop").value,
  person:players[$("singer").selectedIndex],dye:$("dye").selectedIndex,
  ease:$("ease").checked,book:$("book").checked,body:$("body").checked,
  ghost:$("ghost").checked,socks:$("socks").checked
});
const tiles=Array.from({length:Math.max(8,...players.map(p=>p.recline.flat.frames.length))},(_,i)=>{
  const tile=document.createElement("button");
  const art=document.createElement("canvas");
  art.width=40;art.height=36;
  tile.append(art,String(i+1));
  tile.setAttribute("aria-label","Frame "+(i+1));
  tile.onclick=()=>step(i);
  $("frames").append(tile);
  return tile;
});
function paint(){
  const s=settings();
  draw($("actor"),frame,s);
  draw($("tiny"),frame,s);
  $("seek").value=frame+1;
  $("count").textContent=(frame+1)+" / "+beats(s);
  tiles.forEach((t,i)=>t.setAttribute("aria-current",frame===i));
}
function refresh(){
  const mug=$("prop").querySelector('[value="mug"]');
  mug.disabled=$("pose").selectedIndex===4;
  if(mug.disabled && mug.selected)$("prop").value="none";
  const s=settings();
  $("rigLabel").style.display=s.pose===4 && s.book && s.body?"flex":"none";
  for(const id of ["ease","ghost","body"])$(id).parentElement.hidden=noticing(s);
  const wide=s.pose>=2 && !noticing(s), count=beats(s);
  frame%=count;
  $("seek").max=count;
  $("frames").style.setProperty("--count",count);
  tiles.forEach((t,i)=>t.hidden=i>=count);
  document.querySelector(".stage").classList.toggle("back",s.pose===4);

  document.querySelector(".stage").classList.toggle("wide",wide);
  for(const canvas of [$("actor"),$("tiny")]){
    canvas.width=wide?96:64;
    canvas.height=s.pose===4?80:64;
  }
  for(const tile of tiles){
    tile.firstChild.width=noticing(s)?52:s.pose?96:40;
    tile.firstChild.height=noticing(s)?44:s.pose?$("actor").height:36;
  }
  sizeStage();
  $("rate").textContent=$("speed").value+" fps";
  $("actor").setAttribute("aria-label",s.person.name+", "+$("pose").value);
  $("hint").textContent=lessons[s.pose] || (s.ghost?
    "Pause and step forward. The pale socks show the last pose. More space between drawings means faster movement.":
    !s.body?"Watch the knees. They stay anchored while the ankles travel. Each sock pivots in an arc. The right one follows a beat later.":
    !s.ease?"Now the ankles travel equal distances sideways on every beat. Turn the linger back on and watch what happens just before they change direction.":
    "Slow the tempo to 2 fps and compare frames 1, 2 and 3. The foot on the left moves a little, then a lot. That change in spacing gives the swing its weight.");
  tiles.forEach((t,i)=>draw(t.firstChild,i,s,true));
  paint();
}
function schedule(){
  clearTimeout(timer);
  if(!playing||document.hidden)return;
  timer=setTimeout(()=>{
    frame=(frame+1)%beats(settings());
    paint();schedule();
  },1000*(reading(settings())?.[frame].hold??1)/Number($("speed").value));
}
function run(on){
  playing=on;
  $("play").textContent=on?"Ⅱ Pause":"▶ Play";
  schedule();
}
function step(i){
  run(false);
  const count=beats(settings());
  frame=(i+count)%count;
  paint();
}
$("back").onclick=()=>step(frame-1);
$("next").onclick=()=>step(frame+1);
$("seek").oninput=()=>step(Number($("seek").value)-1);
$("play").onclick=()=>run(!playing);
$("pose").oninput=()=>{frame=0;refresh();schedule()};
document.querySelector(".controls").oninput=()=>{refresh();schedule()};
$("reset").onclick=()=>{
  document.querySelectorAll("select").forEach(el=>el.selectedIndex=0);
  document.querySelectorAll("input[type=checkbox]").forEach(el=>el.checked=el.defaultChecked);
  $("speed").value=5;
  frame=0;refresh();run(!motion.matches);
};
motion.onchange=()=>{if(motion.matches)run(false)};
document.addEventListener("visibilitychange",schedule);
function sizeStage(){
  const stage=document.querySelector(".stage");
  const scale=Math.min(8,stage.clientWidth/$("actor").width,stage.clientHeight/$("actor").height);
  const size=$("actor").width===96?scale:Math.floor(scale);
  $("actor").style.width=size*$("actor").width+"px";
  stage.style.setProperty("--ledge",size*($("actor").height/2-20)+"px");
  stage.style.setProperty("--unit",size+"px");
}
new ResizeObserver(sizeStage).observe(document.querySelector(".stage"));
if(location.hash==="#kit"){
  $("singer").value="Kit";
  $("pose").selectedIndex=4;
  $("prop").value="robe";
}
refresh();run(!motion.matches);

// Keep keyboard navigation in reading order when the stage stacks.
const narrow=matchMedia("(max-width:720px)");
function placeTimeline(){
  const timeline=document.querySelector(".timeline");
  const focused=document.activeElement;
  if(narrow.matches)document.querySelector(".controls").before(timeline);
  else document.querySelector(".work").after(timeline);
  if(timeline.contains(focused))focused.focus({preventScroll:true});
}
narrow.onchange=placeTimeline;
placeTimeline();
