/* node publish.js <new index.html> <repo folder> : lays out live/manifest.json and only the parts the shipped apps lack */
const fs=require('fs'),path=require('path'),zlib=require('zlib'),{split,sha}=require('./app/update.js'),[,,b,repo]=process.argv;
const base=new Set(split(fs.readFileSync('shipped/index.html','utf8')).map(p=>sha(Buffer.from(p)))),s=fs.readFileSync(b,'utf8'),v=+/window\.BUILD=(\d+)/.exec(s)[1],parts=[],d=path.join(repo,'live','parts');fs.mkdirSync(d,{recursive:true});let n=0,z=0;const use=new Set();
for(const p of split(s)){const h=sha(Buffer.from(p));parts.push(h);if(!base.has(h)){const g=zlib.gzipSync(p,{level:9});fs.writeFileSync(path.join(d,h+'.gz'),g);use.add(h+'.gz');n++;z+=g.length}}
for(const f of fs.readdirSync(d))if(!use.has(f))fs.rmSync(path.join(d,f));
fs.writeFileSync(path.join(repo,'live','manifest.json'),JSON.stringify({version:v,parts}));console.log('version',v,'new parts',n,(z/1024).toFixed(0)+' KB');
