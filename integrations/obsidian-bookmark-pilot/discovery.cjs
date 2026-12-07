/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');

function registryPath(platform=process.platform,env=process.env,home=os.homedir()) {
  if(platform==='darwin')return path.join(home,'Library','Application Support','obsidian','obsidian.json');
  if(platform==='win32')return path.join(env.APPDATA||path.join(home,'AppData','Roaming'),'obsidian','obsidian.json');
  return path.join(env.XDG_CONFIG_HOME||path.join(home,'.config'),'obsidian','obsidian.json');
}
function discover(registry=registryPath()) {
  let data;
  try{data=JSON.parse(fs.readFileSync(registry,'utf8'));}
  catch(error){if(error.code==='ENOENT')return [];throw new Error('OBSIDIAN_REGISTRY_UNREADABLE');}
  const seen=new Set(), results=[];
  for(const [id,entry] of Object.entries(data.vaults||{})) {
    if(!entry||typeof entry.path!=='string'||!path.isAbsolute(entry.path))continue;
    try{
      const root=fs.realpathSync(entry.path);
      if(!fs.statSync(root).isDirectory()||seen.has(root))continue;
      seen.add(root);results.push({id,name:path.basename(root),root,open:entry.open===true});
    }catch{/* stale registration */}
  }
  return results;
}
function installed(platform=process.platform,env=process.env,home=os.homedir(),vaults=[]) {
  if(platform==='darwin')return ['/Applications/Obsidian.app',path.join(home,'Applications','Obsidian.app')].some(p=>fs.existsSync(p));
  if(platform==='win32')return [path.join(env.LOCALAPPDATA||home,'Obsidian','Obsidian.exe'),path.join(env.ProgramFiles||'C:\\Program Files','Obsidian','Obsidian.exe')].some(p=>fs.existsSync(p));
  return ['/usr/bin/obsidian','/usr/local/bin/obsidian','/opt/Obsidian/obsidian'].some(p=>fs.existsSync(p))||vaults.length>0;
}
function normalizedOrigin(value){
  const u=new URL(value);
  if(u.origin!==value||u.username||u.password||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))))throw new Error('INVALID_BOOKMARK_PILOT_ORIGIN');
  return u.origin;
}
function publicVaults(vaults,activeRoot){
  return vaults.map(v=>({id:v.id,name:v.name,active:v.root===activeRoot}));
}
function activeVaultKey(root){return createHash('sha256').update(root).digest('hex').slice(0,24);}
module.exports={registryPath,discover,installed,normalizedOrigin,publicVaults,activeVaultKey};
