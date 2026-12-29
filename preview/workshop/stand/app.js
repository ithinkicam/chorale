const $=id=>document.getElementById(id);
const canvas=$('scene'), ctx=canvas.getContext('2d'), stand=$('stand');
const tabs=[...document.querySelectorAll('nav button:not(#size)')];
let kind=0, pose=0, timer, note='';
const names=['The reading pose ›','About socks ›','Kit shipped ›'];
const passage=[
 ['Where I left off','I was trying to show Kit’s far hand without hiding the page. The new angle is still on my desk.'],
 ['Kit · On the phone','Kit put the reading pose on the phone while I was away. The Mac still has the earlier version.'],
 ['Gable · Checked the fit','Gable checked the hand and the book at phone size. The narrowest screen still needs a look.']
];
function page(){
 note=$('margin')?.value??note;
 const pieces=passage.map(([title,body],i)=>'<details '+(i===0||kind===2?'open':'')+'><summary>'+title+'</summary><p>'+body+'</p></details>');
 const aside='<div class="note"><b>♡ Cami · in the margin</b>Could the book hang over the edge? And let’s keep the socks.</div>';
 const title='<small>Chorale / Conversation</small><h2>Getting Kit comfortable</h2>';
 $('paper').innerHTML=title+[
   pieces[0]+'<br><small>Since I stepped away</small>'+pieces[1]+pieces[2]+aside,
   aside+pieces[0]+pieces[1]+pieces[2],
   '<small>Playing together</small><canvas class="visitor" width="64" height="64" aria-label="Kit"></canvas>'+pieces[1]+pieces[2]+pieces[0]+aside
 ][kind]+'<textarea id="margin" aria-label="Sample margin note" placeholder="Leave a thought…" rows="3"></textarea><small>For this sketch only</small>';
 $('margin').value=note;
 const guest=document.querySelector('.visitor');
 if(guest)draw(guest,2,{person:players[1],dye:0,pose:1,body:true,prop:'none'});
}
function paint(frame){
 ctx.clearRect(0,0,360,90);scenery();
 const position=frame!=null?5:pose;
 actor(0,kind===1?14:0,position,frame??(position===5?0:2));
 if(kind===2&&!stand.hidden)actor(1,83,1,2);
}
function look(){
 clearTimeout(timer);
 if(matchMedia('(prefers-reduced-motion: reduce)').matches){paint(4);return;}
 let i=0;
 function step(){
  if(i===players[0].notice.length)return paint();
  paint(i);timer=setTimeout(step,[220,140,90,300,950,170,80,260][i++]??160);
 }
 step();
}
function openStand(on){
 stand.hidden=!on;
 $('toggle').setAttribute('aria-expanded',String(on));
 document.querySelector('section').inert=on&&document.querySelector('main').clientWidth<=850;
 paint();
 if(on)$('close').focus();else $('toggle').focus();
}
function choose(i){
 clearTimeout(timer);kind=i;pose=[5,1,0][i];
 document.body.dataset.kind=i;
 tabs.forEach((tab,j)=>tab.setAttribute('aria-pressed',String(j===i)));
 $('cue').textContent=names[i];page();paint();
}
tabs.forEach((tab,i)=>tab.onclick=()=>choose(i));
$('toggle').onclick=()=>openStand(stand.hidden);
$('cue').onclick=()=>openStand(true);
$('close').onclick=()=>openStand(false);
$('size').onclick=()=>{
 $('size').textContent=document.body.classList.toggle('phone')?'Mac':'Phone';
};
new ResizeObserver(()=>{document.querySelector('section').inert=!stand.hidden&&document.querySelector('main').clientWidth<=850}).observe(document.querySelector('main'));
document.onkeydown=e=>{if(e.key==='Escape'&&!stand.hidden)openStand(false)};
document.querySelector('form').onsubmit=e=>{e.preventDefault();look()};
$('change').onclick=()=>{clearTimeout(timer);pose=({5:1,1:3,3:0,0:5})[pose];paint()};
choose(0);
