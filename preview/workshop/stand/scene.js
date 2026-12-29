function prop(x,y,rows,colors){
 rows.forEach((line,j)=>[...line].forEach((letter,i)=>{
  if(colors[letter]){ctx.fillStyle=colors[letter];ctx.fillRect(x+i,y+j,1,1);}
 }));
}
function scenery(){
 const box=(x,y,w,h,color)=>{ctx.fillStyle=color;ctx.fillRect(x,y,w,h)};
 const violet='#7867a7',dark='#352c58',light='#c4adff',cream='#ffdcaa';
 if(!kind)return;
 if(kind===1){
  box(1,10,2,63,dark);box(3,14,1,59,violet);
  for(let i=0;i<9;i++){
   const x=4+8*i,y=12+Math.round(Math.sin(i*.42)*5);
   box(x,y,8,1,violet);
   if(i%2) {box(x,y,1,5,violet);box(x-1,y+4,3,3,cream);box(x,y+5,1,1,'#ffffff')}
  }
  for(let i=0;i<3;i++){box(7,69-4*i,16-i*2,4,[violet,'#79cfbf','#df96b4'][i]);box(9,70-4*i,12-i*2,2,'#eddbe5')}
  prop(10,49,['...g..g.','gg.g.gg.','.gggg...','...g.gg.','..ggg...','pppppppp','.pppppp.','.pbbbpp.','..pppp..'],{p:'#dea395',b:cream,g:'#83d4b6'});
  prop(71,65,['mmmmm...','maaaamm.','mwwwwm.m','mwwwwmmm','mwwwwm..','.mmmm...','........','mmmmmmm.'],{m:'#91deb9',w:'#65a9ac',a:'#603c58'});
 }else{
  box(0,71,156,2,violet);
  for(let x=1;x<154;x+=17)box(x,72,15,1,light);
  for(let x=3;x<140;x+=49){
   box(x,15,38,56,dark);box(x+2,17,34,53,'#201c41');
   box(x+3,18,32,28,'#302752');box(x+18,17,2,54,violet);
   box(x+2,44,34,2,violet);
   for(let i=0;i<6;i++)box(x+5+(i*13)%28,21+(i*17+x)%21,1,1,cream)
  }
  box(123,24,9,9,cream);box(126,22,9,9,'#302752');
  box(63,69,13,2,violet);box(69,54,1,15,light);
  box(60,46,20,11,violet);box(61,47,8,9,cream);box(70,47,9,9,cream);
  for(const x of [63,72]) for(let y=49;y<55;y+=2)box(x,y,5,1,'#9c6e83');
 }
}
function actor(index,x,position,frame){
 const tile=document.createElement('canvas');tile.width=96;tile.height=64;
 draw(tile,frame,{person:players[index],pose:position,dye:0,ease:true,book:position!==1,socks:true,body:true,prop:'none'});
 ctx.drawImage(tile,x,29);
}
