/* Updates are lists of page parts. A part that is already here (bundled or saved) is reused; only new ones are fetched. */
const fs=require('fs'),path=require('path'),zlib=require('zlib'),crypto=require('crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex').slice(0,40),SHA=/^[0-9a-f]{40}$/;
const split=s=>{const o=[];let i=0;for(;;){const j=s.indexOf('\n<script',i+1);if(j<0){o.push(s.slice(i));break}o.push(s.slice(i,j));i=j}return o};
/* an update code holds the address and the key: HC1-<base64url of 32 key bytes + owner/repo> */
const REPO=/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const readCode=c=>{const m=/HC1-([A-Za-z0-9_-]{50,240})/.exec(String(c||''));if(!m)return null;const b=Buffer.from(m[1],'base64url'),repo=b.subarray(32).toString('latin1');return REPO.test(repo)?{key:b.subarray(0,32),repo,code:'HC1-'+m[1]}:null};
const makeCode=(key,repo)=>'HC1-'+Buffer.concat([key,Buffer.from(repo,'latin1')]).toString('base64url');
const nameOf=(key,h)=>crypto.createHmac('sha256',key).update(h).digest('hex').slice(0,40);
/* the file's own name is sealed in, so files cannot be swapped around */
const seal=(key,name,b)=>{const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(name));const d=Buffer.concat([c.update(b),c.final()]);return Buffer.concat([iv,c.getAuthTag(),d])};
const unseal=(key,name,b)=>{const d=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));d.setAAD(Buffer.from(name));d.setAuthTag(b.subarray(12,28));return Buffer.concat([d.update(b.subarray(28)),d.final()])};
module.exports=({app,net,dialog,base,getWin})=>{
 const dir=path.join(app.getPath('userData'),'live'),parts=path.join(dir,'parts'),cfgF=path.join(dir,'state.json');fs.mkdirSync(parts,{recursive:true});
 const baseV=JSON.parse(fs.readFileSync(path.join(base,'build.json'),'utf8')).version;
 let cfg={};try{cfg=JSON.parse(fs.readFileSync(cfgF,'utf8'))}catch(e){}
 delete cfg.repo;
 const keep=()=>{const t=cfgF+'.tmp';fs.writeFileSync(t,JSON.stringify(cfg));fs.renameSync(t,cfgF)};
 const page=v=>path.join(dir,'page-'+v+'.html');let running=baseV,busy=null,note='',baseParts=null;
 const bundled=()=>{if(!baseParts){baseParts=new Map();for(const p of split(fs.readFileSync(path.join(base,'index.html'),'utf8')))baseParts.set(sha(Buffer.from(p)),p)}return baseParts};
 /* a version that failed to start twice is dropped */
 if(cfg.version&&(cfg.tries||0)>=2){cfg.bad=cfg.version;cfg.version=cfg.good&&cfg.good!==cfg.version?cfg.good:0;cfg.tries=0;keep();note='The last update did not start properly, so the version before it is back.'}
 const usable=v=>v>baseV&&fs.existsSync(page(v));
 const file=()=>{if(usable(cfg.version)){running=cfg.version;cfg.tries=(cfg.tries||0)+1;keep();return page(cfg.version)}running=baseV;return path.join(base,'index.html')};
 const state=()=>{const s={version:running,repo:cfg.code||'',ready:!!(usable(cfg.version)&&cfg.version!==running),text:note};return s};
 const tell=()=>{const w=getWin();if(w&&!w.isDestroyed())w.webContents.send('update',state())};
 /* put a version together and only then switch to it */
 async function install(m,fetchPart){
  if(!m||!Number.isInteger(m.version)||!Array.isArray(m.parts)||m.parts.length>4000||!m.parts.every(p=>SHA.test(p)))throw Error('That is not a Hustle City update');
  if(m.version<=baseV||m.version<=(cfg.version||0))return false;
  const have=bundled(),out=[];let n=0;
  for(const h of m.parts){let t=have.get(h);if(t===undefined){const f=path.join(parts,h);if(fs.existsSync(f)&&sha(fs.readFileSync(f))===h)t=fs.readFileSync(f,'utf8');else{const b=await fetchPart(h);if(sha(b)!==h)throw Error('A piece of the update arrived damaged. Try again');fs.writeFileSync(f,b);t=b.toString('utf8');n++}}out.push(t)}
  const t=page(m.version)+'.tmp';fs.writeFileSync(t,out.join(''));fs.renameSync(t,page(m.version));cfg.version=m.version;cfg.tries=0;keep();
  for(const f of fs.readdirSync(dir))if(/^page-\d+\.html$/.test(f)&&![page(cfg.version),page(cfg.good),page(running)].includes(path.join(dir,f)))fs.rmSync(path.join(dir,f),{force:true});
  const use=new Set(m.parts);for(const f of fs.readdirSync(parts))if(!use.has(f))fs.rmSync(path.join(parts,f),{force:true});
  return true}
 const get=async u=>{const r=await net.fetch(u,{cache:'no-store',redirect:'error'});if(!r.ok)throw Error(r.status===404?'No updates have been published there yet':'The update server answered '+r.status);return Buffer.from(await r.arrayBuffer())};
 async function check(loud){
  const K=readCode(cfg.code);if(!K){if(loud){note='Paste your update code first, or use "Install an update file".';tell()}return state()}
  if(busy)return state();busy=true;
  try{const root='https://raw.githubusercontent.com/'+K.repo+'/main/live/',raw=await get(root+'manifest.bin');let m;
   try{m=JSON.parse(unseal(K.key,'manifest',raw).toString('utf8'))}catch(e){throw Error('this update code no longer works. Ask for the new one')}
   if(m.version===cfg.bad)note='';else{const ok=await install(m,async h=>{const n=nameOf(K.key,h);return zlib.gunzipSync(unseal(K.key,n,await get(root+'parts/'+n+'.bin')))});note=ok?'New version downloaded.':loud?'You already have the newest version.':note}
  }catch(e){if(loud)note='Could not update: '+e.message}
  busy=null;tell();return state()}
 async function fromFile(f){try{const m=JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));const ok=await install(m,async h=>{const d=m.data&&m.data[h];if(!d)throw Error('This update needs a newer copy of the app');return Buffer.from(d,'utf8')});note=ok?'Update installed.':'You already have this version or a newer one.'}catch(e){note='Could not install that file: '+e.message}tell();return state()}
 async function pick(){const r=await dialog.showOpenDialog(getWin(),{title:'Choose a Hustle City update',defaultPath:app.getPath('downloads'),filters:[{name:'Hustle City update',extensions:['hcupdate']}],properties:['openFile']});return r.canceled?state():fromFile(r.filePaths[0])}
 /* a downloaded update file is offered by itself */
 async function look(){let best=null;try{for(const n of fs.readdirSync(app.getPath('downloads')))if(/^Hustle City.*\.hcupdate$/i.test(n)){const f=path.join(app.getPath('downloads'),n),t=fs.statSync(f).mtimeMs;if(!best||t>best.t)best={f,t}}}catch(e){}
  if(!best||best.t<=(cfg.seen||0))return;cfg.seen=best.t;keep();let v=0;try{v=JSON.parse(zlib.gunzipSync(fs.readFileSync(best.f)).toString('utf8')).version}catch(e){return}if(v<=Math.max(baseV,cfg.version||0))return;
  const a=await dialog.showMessageBox(getWin(),{type:'question',buttons:['Install it','Not now'],defaultId:0,cancelId:1,message:'There is a Hustle City update in your Downloads folder.',detail:path.basename(best.f)});if(a.response===0)await fromFile(best.f)}
 const repo=r=>{r=String(r||'').trim();if(!r){delete cfg.code;keep();note='';tell();return state()}const k=readCode(r);if(!k){note='That is not an update code. It starts with HC1-';tell();return state()}cfg.code=k.code;keep();note='';return check(true)};
 const good=()=>{cfg.tries=0;if(running!==baseV)cfg.good=running;keep()},back=()=>{cfg.bad=cfg.version;cfg.version=0;cfg.good=0;cfg.tries=0;note='';keep()};
 return {file,state,check,fromFile,pick,look,repo,good,back,baseV};
};
Object.assign(module.exports,{split,sha,readCode,makeCode,nameOf,seal,unseal});
