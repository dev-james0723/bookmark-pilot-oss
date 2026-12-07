/* eslint-disable @typescript-eslint/no-require-imports */
// Stable IDs remain in metadata. Filenames are presentation only.
const {createHash}=require('node:crypto');
const SOURCE_TITLE='X 社群書籤來源';
const SOURCE_PATH='Social Intelligence/Platforms/'+SOURCE_TITLE+'.md';
const SOURCE_START='<!-- bp:source-index:start -->',SOURCE_END='<!-- bp:source-index:end -->';
const key=s=>String(s||'').normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('en-US');
const GENERIC=new Set(['personal','personal / reference','personal/reference','personal & reference','reference','uncategorized','unclassified','未分類','個人','個人 / 參考','x','x.com','twitter','twitter.com','x社群','x 社群','x 社群書籤來源','x 資訊社群來源','media & content','video','影片','影片連結','link','links','general','misc','miscellaneous']);
function isBroadTopic(value){return GENERIC.has(key(value));}
function clean(value,max=200){return String(value||'').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);}
function isPlaceholder(value){
  const s=key(value);
  return !s||/^(?:x\.com|twitter\.com|untitled|無標題|未命名|saved x post(?: \d+)?|x[- ]?\d{1,25}|\d{1,25})$/.test(s)||/^https?:\/\//.test(s);
}
function excerpt(value){
  const s=clean(String(value||'').replace(/https?:\/\/[^\s<>()]+/gi,' ').replace(/\b(?:x|twitter)\.com\b/gi,' ').replace(/^\s*(?:RT\s+)?@[\w_]+\s*[:：]?\s*/,'').replace(/[<>[\]{}]/g,' '),280);
  if(Array.from(s.replace(/[\s\p{P}\p{S}]/gu,'')).length<12||isPlaceholder(s))return '';
  const first=s.match(/^.{12,100}?[。！？!?](?:\s|$)/u)?.[0]||s;
  const chars=Array.from(first);
  return chars.length>95?chars.slice(0,92).join('')+'…':first;
}
function displayTitle(item){
  if(!isPlaceholder(item.title))return clean(item.title,200);
  return excerpt(item.summary)||excerpt(item.text)||'X 收藏 · 待補標題 · '+String(item.id).slice(-8);
}
function filenameStem(value){
  let s=clean(value,220).replace(/[<>:"/\\|?*#\[\]^]/g,' ').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'').trim();
  if(!s)s='未命名收藏';
  if(/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s))s='收藏 '+s;
  while(Buffer.byteLength(s,'utf8')>145)s=Array.from(s).slice(0,-1).join('');
  return s.replace(/[. ]+$/g,'')||'未命名收藏';
}
const pathKey=value=>String(value).normalize('NFC').toLocaleLowerCase('en-US');
function choosePath(folder,title,stableId,occupied){
  const stem=filenameStem(title),hash=createHash('sha256').update(String(stableId)).digest('hex');
  const suffix=/^\d{1,25}$/.test(String(stableId))?String(stableId).slice(-8):hash.slice(0,8);
  const choices=[stem,stem+' · '+suffix,stem+' · '+hash.slice(0,16)];
  for(const candidate of choices){
    const p=folder+'/'+candidate+'.md';
    if(!occupied(p))return p;
  }
  throw Error('READABLE_PATH_COLLISION');
}
function allLabels(tags){
  const seen=new Set(),out=[];
  for(const value of tags||[]){
    const label=clean(value,90),k=key(label);
    if(!label||seen.has(k))continue;
    seen.add(k);out.push(label);
  }
  return out.slice(0,25);
}
function specificLabels(tags){return allLabels(tags).filter(t=>!isBroadTopic(t)).slice(0,12);}
function sourceAnchors(degrees){
  return [...degrees].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,30);
}
function sourceIndexBlock(degrees){
  const fence=String.fromCharCode(96).repeat(3);
  return [SOURCE_START,'','## Bookmark Pilot 收藏索引','','以下係同一個 X 來源嘅新版收藏；搜尋結果按實際筆記更新。未分類收藏唔會被強行推斷主題。','',fence+'query','path:"Social Intelligence/Bookmarks/Bookmark Pilot"',fence,'','### 常用知識主題','',...sourceAnchors(degrees).map(([p])=>'- [['+p.slice(0,-3)+']]'),'',''+SOURCE_END].join('\n');
}
function sourceIndexRegion(text){
  const a=text.indexOf(SOURCE_START),b=text.indexOf(SOURCE_END);
  if(a<0&&b<0)return null;
  if(a<0||b<a||text.indexOf(SOURCE_START,a+SOURCE_START.length)>=0||text.indexOf(SOURCE_END,b+SOURCE_END.length)>=0)throw Error('SOURCE_INDEX_CONFLICT');
  return {start:a,end:b+SOURCE_END.length,value:text.slice(a,b+SOURCE_END.length)};
}
module.exports={SOURCE_TITLE,SOURCE_PATH,SOURCE_START,SOURCE_END,sourceAnchors,sourceIndexBlock,sourceIndexRegion,key,pathKey,isBroadTopic,isPlaceholder,displayTitle,filenameStem,choosePath,allLabels,specificLabels};
