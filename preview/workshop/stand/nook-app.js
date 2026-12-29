const $=id=>document.getElementById(id);
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d'),kind=1;
const stand=$('stand'), chat=document.querySelector('article'), dialog=document.querySelector('dialog');
const lines=[
 ['Cami','What if the book hung over the edge a little?'],
 ['June','I’ll try resting it on the ledge. Kit can keep a finger on the page.'],
 ['Cami','I want to see the socks. Obviously.'],
 ['June','Obviously. I’ve got one foot dangling. I’m still working out where the far hand goes.']
];
const entries=[
 ['↳','June · placing the hand','I left off trying to show Kit’s finger on the page.',3],
 ['✓','Kit · live on phone','Kit shipped the first pose. The Mac still has the earlier one.',1],
 ['✧','Book over the edge?','Could the book hang over the edge?',0]
];
const excerpt=(i,start=0,end=lines[i][1].length)=>({i,start,end,words:lines[i][1].slice(start,end)});
const keyOf=({i,start,end})=>[i,start,end].join('/');
const first=excerpt(2);
const pins=new Map([[keyOf(first),{...first,who:'June'}]]);
function el(tag,label){
 const node=document.createElement(tag);
 node.textContent=label;return node;
}
function action(label,click){
 const b=el('button',label);b.onclick=click;return b;
}
function openStand(on){
 stand.hidden=!on;
 $('toggle').setAttribute('aria-expanded',String(on));
 fit();
 if(on)$('close').focus();else $('toggle').focus();
}
function fit(){
 document.querySelector('section').inert=!stand.hidden&&innerWidth<=850;
}
window.addEventListener('resize',fit);
function find(i,part=excerpt(i)){
 if(innerWidth<=850)openStand(false);
 for(const old of chat.querySelectorAll('mark'))old.replaceWith(old.textContent);
 const row=chat.children[i],p=row.querySelector('p'), words=lines[i][1];
 const mark=el('mark',part.words);
 p.replaceChildren(words.slice(0,part.start),mark,words.slice(part.end));
 mark.scrollIntoView({block:'center'});
 row.querySelector('button').focus({preventScroll:true});
}
for(const [symbol,title,body,source] of entries){
 const d=el('details',''), head=el('summary','');
 head.append(el('b',symbol),title);
 d.append(head,el('p',body),action('See passage ↗',()=>find(source)));
 document.querySelector('.marks').append(d);
}
function redraw(){
 $('count').textContent=pins.size||'';
 $('pins').replaceChildren();
 if(!pins.size)$('pins').append(el('small','Select a passage or tap a name in the conversation.'));
 for(const [key,part] of pins){
  const shared=part.who==='Choir';
  const item=el('div','');
  item.className=shared?'pin shared':'pin';
  const remove=action('Remove',()=>{pins.delete(key);redraw();$('close').focus()});
  item.append(el('small',shared?'Whole choir':'Just June & me'),action(part.words,()=>find(part.i,part)),remove);
  $('pins').append(item);
 }
}
function choosePin(part){
 const key=keyOf(part), controls=$('choices');
 $('heading').textContent='Bookmark';
 dialog.querySelector('blockquote').textContent=part.words;
 function save(who){
   if(who)pins.set(key,{...part,who});else pins.delete(key);
   redraw();dialog.close();
 }
 function share(){
   $('heading').textContent='Share these words with everyone?';
   controls.replaceChildren(el('small','Only this excerpt. The rest of the conversation stays here. This is a simulation.'),action('Share with choir',()=>save('Choir')));
   controls.querySelector('button').focus();
 }
 controls.replaceChildren();
 if(!pins.has(key))controls.append(action('Just June & me',()=>save('June')));
 if(pins.get(key)?.who!=='Choir')controls.append(action('Whole choir…',share));
 if(pins.has(key))controls.append(action('Remove bookmark',()=>save(null)));
 dialog.showModal();
}
function selection(){
 const sel=window.getSelection();
 if(!sel?.rangeCount||sel.isCollapsed)return null;
 const range=sel.getRangeAt(0);
 const p=[...chat.querySelectorAll('p')].find(node=>node.contains(range.commonAncestorContainer));
 if(!p||!range.toString().trim())return null;
 const before=range.cloneRange();
 before.selectNodeContents(p);
 before.setEnd(range.startContainer,range.startOffset);
 const start=before.toString().length;
 return excerpt([...chat.children].indexOf(p.parentNode),start,start+range.toString().length);
}
let chosen;
document.addEventListener('selectionchange',()=>{
 if(dialog.open)return;
 chosen=selection();
 $('keep').hidden=!chosen;
});
$('keep').onpointerdown=e=>e.preventDefault();
$('keep').onclick=()=>{if(chosen)choosePin(chosen)};
dialog.onclose=()=>{
 window.getSelection().removeAllRanges();
 $('keep').hidden=true;
};
lines.forEach(([name,words],i)=>{
 const row=el('div',''),head=el('div','');
 const button=action(name,()=>choosePin(excerpt(i)));
 button.title='Bookmark this message';
 button.setAttribute('aria-label',name+' · Bookmark this message');
 row.className='line';head.className='by';
 head.append(button);row.append(head,el('p',words));chat.append(row);
 row.oncontextmenu=e=>{
   if(e.shiftKey||e.pointerType==='touch'||!matchMedia('(hover:hover)').matches)return;
   const part=selection();
   if(!window.getSelection().isCollapsed&&!part)return;
   e.preventDefault();choosePin(part??excerpt(i));
 };
});
$('cancel').onclick=()=>dialog.close();
$('toggle').onclick=()=>openStand(stand.hidden);
$('close').onclick=()=>openStand(false);
document.onkeydown=e=>{if(e.key==='Escape'&&!dialog.open&&!stand.hidden)openStand(false)};
let pose=5, timer;
function paint(frame){
 ctx.clearRect(0,0,88,90);scenery();actor(0,14,frame===undefined?pose:5,frame??2);
}
$('character').onclick=()=>{clearTimeout(timer);pose=pose===5?1:5;paint()};
document.querySelector('form').onsubmit=e=>{
 e.preventDefault();clearTimeout(timer);paint(4);
 if(!matchMedia('(prefers-reduced-motion: reduce)').matches)timer=setTimeout(()=>paint(),1300);
};
const draft=document.querySelector('textarea');
draft.oninput=()=>{draft.style.height='auto';draft.style.height=draft.scrollHeight+'px'};
function tail(){
 chat.scrollTop=chat.scrollHeight;
}
draft.onfocus=()=>{if(chat.scrollHeight-chat.scrollTop-chat.clientHeight<3)tail()};
redraw();paint();document.fonts.ready.then(tail);
