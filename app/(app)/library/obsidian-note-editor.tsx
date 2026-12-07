'use client';
import { useEffect, useState } from 'react';
import { validAnnotation } from '../../../lib/obsidian-sync-contract';
export function ObsidianNoteEditor({id}:{id:string}){
  const [base,setBase]=useState<{workspace:string;notes:string}|null>(null);
  const [text,setText]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    if(!/^\d{1,25}$/.test(id))return;
    const controller=new AbortController();
    void fetch('/api/obsidian/sync?id='+encodeURIComponent(id),{cache:'no-store',signal:controller.signal})
      .then(async r=>{if(!r.ok)throw Error();return r.json();})
      .then(d=>{if(controller.signal.aborted)return;setBase({workspace:d.workspace,notes:d.notes});setText(d.notes);setMessage('');})
      .catch(()=>{if(!controller.signal.aborted)setMessage('未能讀取網站註釋。');});
    return()=>controller.abort();
  },[id,reload]);
  async function save(){
    if(!base||busy||!validAnnotation(text)||!validAnnotation(base.notes))return;
    setBusy(true);setMessage('');
    try{
      const response=await fetch('/api/obsidian/sync',{method:'PATCH',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id,workspace:base.workspace,expected:base.notes,notes:text})});
      if(response.status===409){setMessage('註釋已被另一邊更新，未覆蓋任何資料。請先複製你嘅草稿，再重新讀取。');return;}
      if(!response.ok)throw Error();
      setBase({...base,notes:text});setMessage('網站註釋已儲存。下一次雙向同步會更新選定 Vault。');
    }catch{setMessage('未能確認儲存成功；原始草稿已保留。');}
    finally{setBusy(false);}
  }
  if(!/^\d{1,25}$/.test(id))return null;
  return <section className="pilot-section"><h3>Obsidian 同步註釋</h3>
    <p>此欄只同步 Obsidian Note 入面明確標記嘅 Bookmark Pilot annotation，唔會上傳你其他私人筆記。</p>
    <textarea rows={4} aria-label="Obsidian 同步註釋" value={text} disabled={!base||busy} onChange={e=>setText(e.target.value)}/>
    <p>{new TextEncoder().encode(text).length} / 2000 bytes</p>
    <div className="obsidian-buttons"><button className="pilot-button" disabled={!base||busy||text===base.notes||!validAnnotation(text)||!validAnnotation(base.notes)} onClick={()=>void save()}>儲存同步註釋</button><button className="pilot-button" disabled={busy} onClick={()=>setReload(v=>v+1)}>重新讀取網站註釋</button></div>
    {message&&<p role="status">{message}</p>}</section>;
}
