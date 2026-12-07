import { readFileSync,existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const entries=JSON.parse(readFileSync('skills/agent-x/registry.json','utf8'));
function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value);}
let previous=[];
try {previous=JSON.parse(execFileSync('git',['show','HEAD:skills/agent-x/registry.json'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));}catch{}
const seen=new Set();
for(const entry of entries){
  if(seen.has(entry.id))throw new Error('Duplicate capability '+entry.id);seen.add(entry.id);
  if(!['knowledge','workflow','tool','policy','evaluator'].includes(entry.kind))throw new Error('Unclassified capability '+entry.id);
  if(!/^\d+\.\d+\.\d+$/.test(entry.version))throw new Error('Invalid version '+entry.id);
  if(!entry.active)continue;
  if(!entry.consumers?.length||!entry.tests?.length||![entry.implementation,...entry.consumers,...entry.tests].every(existsSync))throw new Error('Orphan active capability '+entry.id);
  if(entry.kind==='tool'&&!readFileSync(entry.implementation,'utf8').includes("'"+entry.tool+"'"))throw new Error('Missing typed tool '+entry.id);
  const {contentHash,...metadata}=entry;
  const hash=createHash('sha256').update(canonical(metadata)+'\n').update(readFileSync(entry.implementation)).digest('hex');
  if(hash!==contentHash)throw new Error('Content hash mismatch '+entry.id+'; review and update version/hash together');
  const old=previous.find(c=>c.id===entry.id);
  if(old&&old.contentHash!==contentHash&&old.version===entry.version)throw new Error('Content changed without version update '+entry.id);
}
console.log('Agent X capability integrity: '+entries.length+' capabilities verified.');
