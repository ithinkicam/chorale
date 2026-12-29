import {readFileSync as read,writeFileSync as write,mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {themes} from '../../../shared/choir/themes.js';
import {cast} from '../../../shared/choir/cast.js';
import {portrait,defaultInks} from '../../../shared/choir/portraits.js';
import {notice} from '../../../native/noticing/notice.js';
const src=file=>read(new URL(file,import.meta.url),'utf8');
const people=['June','Kit'].map((name,i)=>{
 const singer={...cast().find(x=>x.name===name),hood:i?'claude':'codex'};
 return {rows:portrait(singer).slice(0,42),skin:defaultInks.skin[singer.skin],notice:notice(singer,defaultInks,portrait)};
});
const css=':root{'+Object.entries(themes.Midnight).map(([k,v])=>'--'+k+':'+v).join(';')+'}'+['Regular','SemiBold'].map((style,i)=>'@font-face{font-family:Plex;font-weight:'+(i?600:400)+';src:url(data:font/otf;base64,'+read(homedir()+'/Library/Fonts/IBMPlexMono-'+style+'.otf','base64')+')}').join('');
export function build(name,base){
const js='const inks='+JSON.stringify(defaultInks)+', players='+JSON.stringify(people)+';\n'+['../poses.js','../draw.js','scene.js',base+'app.js'].map(src).join('\n');
mkdirSync('artifacts',{recursive:true});
write('artifacts/'+name+'.page.html',src(base+'page.html').replace('/*style*/',()=>css+src(base+'style.css')).replace('/*app*/',()=>js));
}
build('stand','');
