import { ESLint } from 'eslint';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const base=process.argv[process.argv.indexOf('--base')+1];
if(!process.argv.includes('--base')||!base)throw new Error('Usage: node scripts/check-agent-knowledge-lint.mjs --base <commit>');
const run=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
const sha=run('rev-parse','--verify',base+'^{commit}');
const files=[...new Set([...run('diff','--name-only',sha).split('\n'),...run('ls-files','--others','--exclude-standard').split('\n')])].filter(path=>/\.(ts|tsx|mts|mjs)$/.test(path));
const lint=new ESLint();const regressions=[];let currentErrors=0,currentWarnings=0,baselineErrors=0,baselineWarnings=0;
function keys(messages,source){const lines=source.split('\n');const result=new Map();for(const m of messages){const key=JSON.stringify([m.ruleId,m.severity,m.message,lines[m.line-1]?.trim()]);result.set(key,(result.get(key)||0)+1);}return result;}
for(const file of files){
  const source=readFileSync(file,'utf8');const [current]=await lint.lintText(source,{filePath:file});
  let old='';try{old=run('show',sha+':'+file);}catch{}
  const [baseline]=await lint.lintText(old,{filePath:file});
  currentErrors+=current.errorCount;currentWarnings+=current.warningCount;baselineErrors+=baseline.errorCount;baselineWarnings+=baseline.warningCount;
  const oldKeys=keys(baseline.messages,old);
  for(const [key,count] of keys(current.messages,source))if(count>(oldKeys.get(key)||0))regressions.push({file,count:count-(oldKeys.get(key)||0),diagnostic:JSON.parse(key)});
}
console.log(JSON.stringify({base:sha,files:files.length,currentErrors,currentWarnings,baselineErrors,baselineWarnings,newFindings:regressions},null,2));
if(regressions.length)process.exitCode=1;
