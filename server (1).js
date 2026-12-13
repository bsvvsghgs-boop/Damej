const http=require('http'),fs=require('fs'),path=require('path');
const {WebSocketServer}=require('ws');
const crypto=require('crypto');
const ADMIN_PW=process.env.ADMIN_PASSWORD||'';
const BANNED=new Set(),MUTED=new Set(),FAILS={};
const PORT=process.env.PORT||3000;
const PUB=__dirname;
const ALLOW=new Set(['index.html','admin.html','manifest.json','icon-192.png','icon-512.png']);
const MIME={'.html':'text/html; charset=utf-8','.json':'application/json','.png':'image/png'};
const LEVELS={
 easy:{pool:300,rate:15,every:15000,send:.4,mult:.85,minOdds:0,look:0},
 medium:{pool:500,rate:22,every:10000,send:.5,mult:1,minOdds:.3,look:8},
 hard:{pool:800,rate:32,every:7000,send:.6,mult:1.1,minOdds:.4,look:10}
};
const ROOMS=10,MAXP=7,NAI=3,WIN=40;
const NOBUY=new Set(['Saudi Arabia','Russia','United States of America','France','Germany','Canada','China','India']);

const server=http.createServer((req,res)=>{
 let f=req.url.split('?')[0];if(f==='/')f='/index.html';
 const name=f.replace(/^\//,'');
 if(!ALLOW.has(name)){res.writeHead(404);return res.end('404')}
 fs.readFile(path.join(PUB,name),(e,d)=>{
  if(e){res.writeHead(404);return res.end('404')}
  res.writeHead(200,{'Content-Type':MIME[path.extname(name)]||'application/octet-stream'});res.end(d);
 });
});
const wss=new WebSocketServer({server});

// ---------- holat ----------
const MAP={names:[],c:{},a:{}};
const newState=lv=>({owner:{},gar:{},players:{},ais:[],level:lv||'medium',over:null,paused:false,priceOv:{}});
const rooms=Array.from({length:ROOMS},()=>newState());
let S=rooms[0],RID=0;
const use=i=>{RID=i;S=rooms[i]};
function fresh(){S=rooms[RID]=newState(S.level)}

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const area=n=>MAP.a[n]||300000;
const price=n=>S.priceOv[n]!=null?S.priceOv[n]:Math.round((1000+3.2*Math.sqrt(area(n)))/50)*50;   // katta davlat = qimmat
const g=n=>S.gar[n]??(S.gar[n]=Math.round(200+Math.sqrt(area(n))*.35));
const ctl=n=>S.owner[n]||null;
const terr=c=>MAP.names.filter(n=>ctl(n)===c);
const player=c=>Object.values(S.players).find(p=>p.country===c);
const aiOf=c=>S.ais.find(a=>a.country===c);
const label=c=>{const p=player(c);if(p)return p.name;const a=aiOf(c);return a?a.name:'mustaqil'};
const def=n=>{const c=ctl(n),p=player(c),a=aiOf(c);return g(n)+(p?p.soldiers*.15:a?a.sold*.1:0)};
function dist(a,b){
 const [la1,lo1]=MAP.c[a],[la2,lo2]=MAP.c[b],r=Math.PI/180;
 const x=Math.sin((la2-la1)*r/2)**2+Math.cos(la1*r)*Math.cos(la2*r)*Math.sin((lo2-lo1)*r/2)**2;
 return 12742*Math.asin(Math.sqrt(x));
}
const bc=o=>{const m=JSON.stringify(o);wss.clients.forEach(c=>c.readyState===1&&c.room===RID&&c.send(m))};
const ev=m=>bc({t:'log',m});
const roomList=()=>rooms.map((r,i)=>({id:i,n:Object.keys(r.players).length,max:MAXP,level:r.level,over:!!r.over,paused:r.paused}));
const lobby=()=>{const m=JSON.stringify({t:'rooms',list:roomList()});wss.clients.forEach(c=>c.readyState===1&&c.room==null&&c.send(m))};
const to=(ws,o)=>ws.readyState===1&&ws.send(JSON.stringify(o));
const say=(ws,m)=>to(ws,{t:'log',m});
const snap=()=>({t:'state',owner:S.owner,gar:S.gar,players:S.players,
 ais:S.ais.map(a=>({name:a.name,country:a.country,sold:Math.round(a.sold)})),level:S.level,over:S.over,paused:S.paused,priceOv:S.priceOv});

function deadCheck(){for(const p of Object.values(S.players))p.dead=terr(p.country).length===0}
function checkOver(){
 if(S.over||!S.ais.length)return;
 const ps=Object.values(S.players);if(!ps.length)return;
 const w=ps.find(p=>terr(p.country).length>=WIN);
 if(w)S.over='🏆 '+w.name+' g‘alaba qozondi!';
 else if(S.ais.every(a=>terr(a.country).length===0))S.over='🏆 Hamma AI yo‘q qilindi! O‘yinchilar g‘alaba qozondi!';
 else if(ps.every(p=>p.dead))S.over='😵 AI lar g‘alaba qozondi!';
}
function sync(){deadCheck();checkOver();bc(snap());lobby()}
function capture(n,who,troops){S.owner[n]=who;S.gar[n]=Math.round(troops)}

// ---------- urush ----------
function nearestOwn(by,n){
 const mine=terr(by);if(!mine.length)return n;
 let b=mine[0],bd=1e18;
 for(const m of mine){const d=dist(n,m);if(d<bd){bd=d;b=m}}
 return b;
}
function attackFlow(by,lab,n,send,mult,refund){
 bc({t:'war',from:nearestOwn(by,n),to:n,by,lab:lab.slice(0,10)});
 const rid=RID;
 const run=()=>{
  use(rid);
  if(S.over)return;
  if(S.paused)return setTimeout(run,1000);
  if(ctl(n)===by||!terr(by).length){refund();return sync()}
  const was=ctl(n),d=def(n),ch=clamp(send/(send+d)*mult,.05,.9);
  const fo=(player(was)||aiOf(was))?' ('+label(was)+' dan)':'';
  if(Math.random()<ch){
   capture(n,by,send*.5);
   ev('🏆 '+lab+' '+n+' ni egalladi'+fo+'!');
  }else{
   S.gar[n]=Math.max(50,Math.round(g(n)-send*.3));
   ev('🛡️ '+n+' '+lab+' hujumini qaytardi'+fo+'.');
  }
  sync();
 };
 setTimeout(run,2600);
}

// ---------- xabarlar ----------
wss.on('connection',(ws,req)=>{
 ws.ip=String((req.headers['x-forwarded-for']||req.socket.remoteAddress||'')).split(',')[0].trim();
 ws.alive=true;ws.on('pong',()=>ws.alive=true);
 ws.room=null;to(ws,{t:'rooms',list:roomList()});
 ws.on('message',raw=>{
  let m;try{m=JSON.parse(raw)}catch(e){return}
  if(m.t==='map'){
   if(!MAP.names.length&&Array.isArray(m.list))
    m.list.forEach(x=>{if(typeof x.n==='string'&&x.n.length<80&&isFinite(x.lat)&&isFinite(x.lng)){
     MAP.names.push(x.n);MAP.c[x.n]=[+x.lat,+x.lng];MAP.a[x.n]=clamp(+x.a||300000,5000,2e7)}});
   return;
  }
  if(m.t==='alogin'){
   if(!ADMIN_PW)return to(ws,{t:'a_err',m:'Admin o‘chirilgan: Render’da ADMIN_PASSWORD o‘rnating'});
   const f=FAILS[ws.ip]||(FAILS[ws.ip]={n:0,t:Date.now()});
   if(Date.now()-f.t>60000){f.n=0;f.t=Date.now()}
   if(f.n>=5)return to(ws,{t:'a_err',m:'Juda ko‘p urinish. 1 daqiqa kuting'});
   const h=x=>crypto.createHash('sha256').update(String(x)).digest();
   if(crypto.timingSafeEqual(h(m.pw||''),h(ADMIN_PW))){ws.admin=true;f.n=0;to(ws,{t:'a_ok'});to(ws,{t:'a_hello',names:MAP.names});to(ws,overview())}
   else{f.n++;to(ws,{t:'a_err',m:'Parol noto‘g‘ri'})}
   return;
  }
  if(typeof m.t==='string'&&m.t.startsWith('a_')){if(ws.admin){adminMsg(ws,m);to(ws,overview())}return}
  if(m.t==='enter'){const i=+m.room;if(Number.isInteger(i)&&i>=0&&i<ROOMS){ws.room=i;ws.name=null;use(i);to(ws,snap())}return}
  if(m.t==='lobby'){ws.room=null;ws.name=null;to(ws,{t:'rooms',list:roomList()});return}
  if(ws.room==null)return;
  use(ws.room);
  const p=ws.name&&S.players[ws.name];
  if(S.paused&&['buy','attack','train'].includes(m.t))return say(ws,'⏸ O‘yin to‘xtatilgan');
  switch(m.t){
  case 'join':{
   const name=String(m.name||'').replace(/[<>&"'`]/g,'').trim().slice(0,16);
   if(!name)return to(ws,{t:'err',m:'Ism kiriting'});
   if(BANNED.has(name.toLowerCase()))return to(ws,{t:'err',m:'Siz bloklangansiz'});
   if(S.players[name]){ws.name=name;return to(ws,snap())}
   const c=m.country;
   if(!MAP.names.includes(c))return to(ws,{t:'err',m:'Davlat topilmadi'});
   if(S.owner[c])return to(ws,{t:'err',m:'Bu davlat band!'});
   if(Object.keys(S.players).length>=MAXP)return to(ws,{t:'err',m:'Server to‘la ('+MAXP+' kishi)'});
   S.players[name]={name,country:c,money:5000,soldiers:1000,dead:false,last:0,lastChat:0};
   S.owner[c]=c;S.gar[c]=600;ws.name=name;
   if(!S.ais.length){
    const pref=['United States of America','Russia','China','Brazil','India','Canada','Australia','Saudi Arabia','France','Germany','Indonesia']
     .filter(x=>MAP.names.includes(x)&&!S.owner[x]).sort(()=>Math.random()-.5);
    const rest=MAP.names.filter(x=>!S.owner[x]&&!pref.includes(x)).sort(()=>Math.random()-.5);
    pref.concat(rest).slice(0,NAI).forEach((x,i)=>{
     S.ais.push({name:'AI-'+(i+1),country:x,sold:LEVELS[S.level].pool});
     S.owner[x]=x;S.gar[x]=Math.max(800,g(x));
    });
   }
   ev('👋 '+name+' ('+c+') o‘yinga qo‘shildi');sync();break}
  case 'chat':{
   if(!p)return;
   if(MUTED.has(p.name.toLowerCase()))return say(ws,'🔇 Siz jim qilingansiz');
   const t=String(m.m||'').replace(/[<>]/g,'').trim().slice(0,120);
   if(!t||Date.now()-p.lastChat<800)return;
   p.lastChat=Date.now();bc({t:'chat',from:p.name,m:t});break}
  case 'buy':{
   if(!p||p.dead||S.over)return;
   const n=m.n;
   if(!MAP.names.includes(n)||S.owner[n])return say(ws,'Faqat mustaqil davlatni sotib olish mumkin!');
   if(NOBUY.has(n))return say(ws,'🚫 '+n+' sotilmaydi — faqat urush bilan olinadi!');
   let cost=price(n);
   if(m.dip){
    ev('🤝 '+p.name+' '+n+' bilan muzokara boshladi...');
    if(Math.random()<.4)return ev('❌ '+n+' '+p.name+' taklifini rad etdi.');
    cost=Math.round(cost*1.15);
   }
   if(p.money<cost)return say(ws,'Pul yetarli emas! Kerak: '+cost);
   p.money-=cost;capture(n,p.country,100);
   ev('💵 '+p.name+' '+n+' ni '+cost+' ga sotib oldi!');sync();break}
  case 'attack':{
   if(!p||p.dead||S.over)return;
   const n=m.n;
   if(!MAP.names.includes(n))return;
   if(ctl(n)===p.country)return say(ws,'Bu hudud seniki!');
   if(Date.now()-p.last<2500)return say(ws,'Biroz kuting...');
   if(p.soldiers<100)return say(ws,'Kamida 100 askar kerak!');
   p.last=Date.now();
   const send=Math.max(100,Math.floor(p.soldiers/2));
   p.soldiers-=send;
   ev('⚔️ '+p.name+' → '+n+' ga hujum boshladi ('+send+' askar)!');
   attackFlow(p.country,p.name,n,send,1,()=>{p.soldiers+=send});
   sync();break}
  case 'train':
   if(!p||p.dead||S.over)return;
   if(p.money<500)return say(ws,'Pul yetarli emas!');
   p.money-=500;p.soldiers+=50;ev('🪖 '+p.name+' 50 askar yig‘di.');sync();break;
  case 'level':
   if(LEVELS[m.v]){S.level=m.v;ev('🤖 AI qiyinligi o‘zgardi');sync()}break;
  case 'newgame':
   if(S.over){fresh();bc(snap());lobby()}break;
  }
 });
});

// ---------- daromad va AI ----------
function tick(){
 if(!S.ais.length||S.over||S.paused)return;
 const c=LEVELS[S.level];
 for(const a of S.ais){const k=terr(a.country).length;if(k)a.sold+=c.rate+k*5}
 for(const p of Object.values(S.players)){
  if(p.dead)continue;
  const k=terr(p.country).length;p.money+=k*50;p.soldiers+=k*5;
 }
 sync();
}
setInterval(()=>{for(let i=0;i<ROOMS;i++){use(i);tick()}},5000);

function aiTurn(a){
 if(!a||S.over||S.paused)return;
 const c=LEVELS[S.level],mine=terr(a.country);
 if(!mine.length||!Object.values(S.players).some(p=>!p.dead))return;
 const send=Math.floor(a.sold*c.send);
 if(send<100)return;
 const cand=MAP.names.filter(n=>ctl(n)!==a.country);
 if(!cand.length)return;
 let t;
 if(!c.look)t=cand[Math.random()*cand.length|0];
 else{
  const near=cand.map(n=>({n,d:Math.min(...mine.map(m=>dist(n,m)))}))
   .sort((x,y)=>x.d-y.d).slice(0,c.look)
   .map(x=>({n:x.n,s:def(x.n)-(c.look>=10&&player(ctl(x.n))?60:0)}))
   .sort((x,y)=>x.s-y.s);
  t=near[0].n;
 }
 if(clamp(send/(send+def(t))*c.mult,.05,.9)<c.minOdds)return;
 a.sold-=send;
 ev('⚔️ '+a.name+' → '+t+' ga hujum qilmoqda!');
 attackFlow(a.country,a.name,t,send,c.mult,()=>{a.sold+=send});
}
rooms.forEach((_,i)=>{
 let k=0;
 (function loop(){
  setTimeout(()=>{
   try{use(i);if(S.ais.length&&!S.over)aiTurn(S.ais[k++%S.ais.length])}catch(e){console.error(e)}
   loop();
  },LEVELS[rooms[i].level].every/NAI);
 })();
});


// ---------- ADMIN ----------
function kick(name){
 const p=S.players[name];if(!p)return;
 for(const n of Object.keys(S.owner))if(S.owner[n]===p.country){delete S.owner[n];delete S.gar[n]}
 delete S.players[name];
 wss.clients.forEach(c=>{if(c.room===RID&&c.name===name){c.name=null;to(c,{t:'log',m:'👢 Siz serverdan chiqarildingiz'})}});
 ev('👢 '+name+' serverdan chiqarildi');
}
function overview(){
 const sr=RID;
 const rs=rooms.map((_,i)=>{
  use(i);
  return{id:i,level:S.level,over:S.over,paused:S.paused,
   players:Object.values(S.players).map(p=>({name:p.name,country:p.country,money:p.money,soldiers:p.soldiers,dead:p.dead,
    terr:terr(p.country).length,online:[...wss.clients].some(c=>c.room===i&&c.name===p.name)})),
   ais:S.ais.map(a=>({name:a.name,country:a.country,sold:Math.round(a.sold),terr:terr(a.country).length}))};
 });
 use(sr);
 return{t:'a_over',rooms:rs,banned:[...BANNED],muted:[...MUTED],pw:true};
}
const cleanName=x=>String(x||'').replace(/[<>&"'`]/g,'').trim().slice(0,16);
function adminMsg(ws,m){
 const i=Number.isInteger(+m.room)&&+m.room>=0&&+m.room<ROOMS?+m.room:-1;
 const R=f=>{if(i<0)return;use(i);f()};
 const nm=cleanName(m.name).toLowerCase();
 switch(m.t){
 case 'a_give':R(()=>{
  const p=S.players[m.name];if(!p)return;
  p.money=Math.max(0,Math.round(p.money+(+m.money||0)));
  p.soldiers=Math.max(0,Math.round(p.soldiers+(+m.soldiers||0)));
  ev('🛠 Admin '+p.name+' resurslarini o‘zgartirdi');sync()});break;
 case 'a_kick':R(()=>{kick(m.name);sync()});break;
 case 'a_ban':
  if(!nm)break;BANNED.add(nm);
  for(let r=0;r<ROOMS;r++){use(r);const p=Object.values(S.players).find(x=>x.name.toLowerCase()===nm);if(p){kick(p.name);sync()}}
  break;
 case 'a_unban':BANNED.delete(nm);break;
 case 'a_mute':if(nm)MUTED.add(nm);break;
 case 'a_unmute':MUTED.delete(nm);break;
 case 'a_announce':{
  const t=String(m.text||'').replace(/[<>]/g,'').trim().slice(0,200);if(!t)break;
  const targets=m.room==='all'?rooms.map((_,k)=>k):(i>=0?[i]:[]);
  targets.forEach(k=>{use(k);bc({t:'announce',m:t})});break}
 case 'a_restart':R(()=>{wss.clients.forEach(c=>{if(c.room===RID)c.name=null});fresh();bc(snap());lobby()});break;
 case 'a_pause':R(()=>{S.paused=!!m.v;ev(S.paused?'⏸ Admin o‘yinni to‘xtatdi':'▶ Admin o‘yinni davom ettirdi');sync()});break;
 case 'a_level':R(()=>{if(LEVELS[m.v]){S.level=m.v;ev('🤖 AI qiyinligi o‘zgardi');sync()}});break;
 case 'a_clearchat':R(()=>bc({t:'chatclear'}));break;
 case 'a_terr':R(()=>{
  const c=m.country;if(!MAP.names.includes(c))return;
  const who=String(m.owner||'');
  const p=S.players[who],a=S.ais.find(x=>x.name===who);
  if(p)S.owner[c]=p.country;
  else if(a)S.owner[c]=a.country;
  else if(who===''){delete S.owner[c]}
  else return;
  if(isFinite(m.gar)&&m.gar!=='')S.gar[c]=clamp(Math.round(+m.gar),0,99999);
  if(m.price===''||m.price==null||+m.price===0)delete S.priceOv[c];
  else if(isFinite(m.price))S.priceOv[c]=clamp(Math.round(+m.price),0,999999);
  ev('🛠 Admin '+c+' ni o‘zgartirdi');sync()});break;
 }
}
setInterval(()=>{if([...wss.clients].some(c=>c.admin)){const o=overview();wss.clients.forEach(c=>c.admin&&to(c,o))}},2000);

setInterval(()=>wss.clients.forEach(ws=>{if(!ws.alive)return ws.terminate();ws.alive=false;ws.ping()}),25000);
server.listen(PORT,()=>console.log('Server: http://localhost:'+PORT));
