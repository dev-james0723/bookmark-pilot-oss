'use client';
import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { X, Sparkle } from '@phosphor-icons/react';
import { pageContext } from '../../../lib/agent-x/context';
import { localRecall } from '../../../lib/agent-x/local-recall';
import { cachedAnswer, connectionError, errorMessage, saveDraft, takeDraft, type Connection } from '../../../lib/agent-x/client-connection';
import { loadOfflineLibrarySnapshot } from '../../../lib/offline-db';
import type { AgentXAnswer, ContextRef, SuggestedAction } from '../../../lib/agent-x/contracts';
import { AgentXComposer } from './agent-x-composer';
import { EvidenceStrip } from './evidence-strip';
import { RunProgress } from './run-progress';
import './agent-x.css';

export function AgentXDrawer() {
  const pathname=usePathname(); const [open,setOpen]=useState(false);const [online,setOnline]=useState(true);
  const [context,setContext]=useState<ContextRef[]>([]);const [options,setOptions]=useState<ContextRef[]>([]);
  const [busy,setBusy]=useState(false);const [answer,setAnswer]=useState<AgentXAnswer>();const [error,setError]=useState('');
  const [message,setMessage]=useState('');const [preview,setPreview]=useState<SuggestedAction>();
  const [threads,setThreads]=useState<Array<{id:string;title:string}>>([]);const [history,setHistory]=useState<Array<{role:string;text:string}>>([]);
  const [threadId,setThreadId]=useState<string|undefined>(undefined);const currentRun=useRef<string|undefined>(undefined);const controller=useRef<AbortController|undefined>(undefined);
  const pageRefs=useRef<ContextRef[]>([]);
  const [connection,setConnection]=useState<Connection>({state:'checking'});
  const [draft,setDraft]=useState<{message:string;skill?:string;revision:number}>({message:'',revision:0});
  const submittedSkill=useRef<string|undefined>(undefined);
  const composerDraft=useRef<{message:string;skill?:string}>({message:''});
  const connectionRequest=useRef<Promise<Connection>|undefined>(undefined);
  const connect=useCallback(() => {
    if(connectionRequest.current) return connectionRequest.current;
    const task=(async():Promise<Connection>=>{
      try {
        const response=await fetch('/api/agent-x/connection',{method:'POST',cache:'no-store'});
        const payload=await response.json();
        const result:Connection=response.ok?{state:'connected',reasoningAvailable:payload.reasoningAvailable,blocker:payload.blocker}:connectionError(payload.error);
        setConnection(result);return result;
      } catch {const result:Connection={state:'unavailable'};setConnection(result);return result;}
    })();
    connectionRequest.current=task;
    void task.finally(()=>{connectionRequest.current=undefined;});return task;
  },[]);
  const loadOptions=useCallback(async () => {
    const snapshot=await loadOfflineLibrarySnapshot().catch(()=>null);
    if(snapshot) setOptions(snapshot.bookmarks.flatMap(i=>[{type:'bookmark' as const,id:i.id,label:i.ai_title || i.title || i.primary_tag || i.id},...(i.has_video?[{type:'video' as const,id:i.id,label:i.ai_title || i.title || i.id}]:[])]).concat(snapshot.focus.map(f=>({type:f.kind,id:f.label,label:f.label}))));
    if(navigator.onLine) {
      if((await connect()).state!=='connected') return;
      const [contexts,threadList]=await Promise.allSettled([fetch('/api/agent-x/context',{cache:'no-store'}).then(r=>r.ok?r.json():null),fetch('/api/agent-x/threads',{cache:'no-store'}).then(r=>r.ok?r.json():null)]);
      if(contexts.status==='fulfilled'&&contexts.value?.context) setOptions(contexts.value.context);
      if(threadList.status==='fulfilled'&&threadList.value?.threads) setThreads(threadList.value.threads);
    }
  },[connect]);
  useEffect(()=>{
    const update=()=>setOnline(navigator.onLine);
    const change=(event:Event)=>{const refs=(event as CustomEvent<ContextRef[]>).detail || [];pageRefs.current=refs;setContext(refs);};
    const show=(event:Event)=>{const refs=(event as CustomEvent<ContextRef[]>).detail || [];pageRefs.current=refs;setContext(refs);setOpen(true);void loadOptions();};
    update();
    const restoreTimer=setTimeout(()=>{
      if(new URLSearchParams(window.location.search).get('ask-x')==='1') {
        const saved=takeDraft();
        if(saved) {setContext(saved.context);pageRefs.current=saved.context;composerDraft.current=saved;setDraft({...saved,revision:1});}
        setOpen(true);void loadOptions();
      }
    },0);
    window.addEventListener('online',update);window.addEventListener('offline',update);window.addEventListener('bookmark-pilot:agent-context',change);window.addEventListener('bookmark-pilot:ask-x',show);
    return()=>{clearTimeout(restoreTimer);window.removeEventListener('online',update);window.removeEventListener('offline',update);window.removeEventListener('bookmark-pilot:agent-context',change);window.removeEventListener('bookmark-pilot:ask-x',show);controller.current?.abort();};
  },[loadOptions]);

  function changeOpen(value:boolean) { if(!value) setDraft(previous=>({...composerDraft.current,revision:previous.revision+1}));setOpen(value);if(value) {setContext(pageRefs.current.length?pageRefs.current:pageContext(pathname,new URLSearchParams(window.location.search)));void loadOptions();} }
  async function cancel() {
    if(currentRun.current&&navigator.onLine) { await fetch('/api/agent-x/runs/'+currentRun.current+'/cancel',{method:'POST'}).catch(()=>undefined); }
    controller.current?.abort();setBusy(false);setError('已要求取消；未確認的操作需查看 run 狀態。');
  }
  async function submit(text:string,skill?:string,mutation?:SuggestedAction) {
    if(busy) return;setBusy(true);setError('');setAnswer(undefined);setMessage(text);submittedSkill.current=skill;setPreview(undefined);const ctrl=new AbortController();controller.current=ctrl;
    const requestId=crypto.randomUUID();
    try {
      if(!navigator.onLine) {
        const snapshot=await loadOfflineLibrarySnapshot();const evidence=localRecall(text,snapshot?.bookmarks||[],context);
        setAnswer(cachedAnswer(evidence,requestId));return;
      }
      const connected=await connect();
      if(ctrl.signal.aborted) return;
      if(connected.state!=='connected') {
        const code=connected.state==='wrong-owner'?'owner-required':connected.state==='sign-in'?'sign-in-required':'agent-runtime-unavailable';
        setError(errorMessage(code));composerDraft.current={message:text,skill};setDraft(d=>({message:text,skill,revision:d.revision+1}));
        if(!mutation) {const snapshot=await loadOfflineLibrarySnapshot().catch(()=>null);if(snapshot&&connected.state!=='wrong-owner') setAnswer(cachedAnswer(localRecall(text,snapshot.bookmarks,context),requestId,connected.state==='sign-in',snapshot.library));}
        return;
      }
      const response=await fetch('/api/agent-x/turns',{method:'POST',headers:{'Content-Type':'application/json'},signal:ctrl.signal,body:JSON.stringify({requestId,threadId:threadId,message:text,modality:'text',context,requestedSkill:skill,page:{pathname},clientState:{online:true,locale:'zh-Hant'},...(mutation?{mutation:{tool:mutation.tool,input:mutation.input}}:{})})});
      const payload=await response.json();if(!response.ok) {setConnection(connectionError(payload.error));throw new Error(payload.error||'agent-runtime-unavailable');}
      currentRun.current=payload.run.id;setThreadId(payload.run.threadId);
      // The selected conversation must exist in the picker immediately, including
      // the first turn; otherwise the native select misleadingly displays New chat.
      setThreads(previous=>previous.some(thread=>thread.id===payload.run.threadId)?previous:
        [{id:payload.run.threadId,title:text.slice(0,120)},...previous]);
      const started=Date.now();
      while(!ctrl.signal.aborted&&Date.now()-started<125000) {
        const status=await fetch('/api/agent-x/runs/'+payload.run.id,{cache:'no-store',signal:ctrl.signal});const result=await status.json();if(!status.ok) throw new Error(result.error||'無法讀取 run');
        if(result.run.answer) {setAnswer(result.run.answer);return;}
        if(!['queued','running'].includes(result.run.status)) {throw new Error(result.run.errorCode || (result.run.status==='cancelled'?'已取消':'執行未完成'));}
        await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{ctrl.signal.removeEventListener('abort',abort);resolve();},750);const abort=()=>{clearTimeout(timer);reject(new Error('已取消'));};ctrl.signal.addEventListener('abort',abort,{once:true});});
      }
      throw new Error('執行狀態仍未確認；不會自動重試。');
    } catch(e) {if(!ctrl.signal.aborted) {setError(errorMessage(e instanceof Error?e.message:''));composerDraft.current={message:text,skill};setDraft(d=>({message:text,skill,revision:d.revision+1}));}}
    finally {setBusy(false);currentRun.current=undefined;}
  }
  async function selectThread(id:string) {
    if(busy) return;setThreadId(id||undefined);setAnswer(undefined);setHistory([]);setMessage('');
    if(id&&navigator.onLine) {const response=await fetch('/api/agent-x/threads/'+id,{cache:'no-store'});if(response.ok) setHistory((await response.json()).messages||[]);}
  }
  return <Dialog.Root open={open} onOpenChange={changeOpen}>
    <Dialog.Trigger className="ax-entry" aria-label="Ask X" title="Ask X"><Sparkle size={18} aria-hidden="true" /><span>Ask X</span></Dialog.Trigger>
    <Dialog.Portal><Dialog.Overlay className="ax-overlay"/><Dialog.Content className="ax-drawer">
      <header className="ax-header"><div><Dialog.Title>Ask X</Dialog.Title></div><Dialog.Close className="ax-close" aria-label="關閉 Ask X"><X size={22}/></Dialog.Close></header>
      <Dialog.Description className="ax-description">從收藏尋找證據，連結研究，確認後再採取行動。</Dialog.Description>
      {online&&<div className="ax-connection" role="status">
        {connection.state==='checking'?'正在檢查連線…':connection.state==='connected'?(connection.reasoningAvailable?'已連接 · Agent X 可以檢索、分析及綜合你的收藏。':'已連接收藏庫 · 雲端推理尚未連接，可先檢索收藏。'):connection.state==='wrong-owner'?'請使用收藏庫擁有者的 X 帳戶登入。':connection.state==='sign-in'?'連接你的 X 帳戶，即可向 Agent X 提問。':'暫時未能連線，可先使用本機收藏。'}
        {(connection.state==='sign-in'||connection.state==='wrong-owner')&&<a href={'/api/x/connect?next='+encodeURIComponent(pathname+'?ask-x=1')} onClick={()=>saveDraft(composerDraft.current.message||message||draft.message,context,composerDraft.current.skill||submittedSkill.current||draft.skill)}>連接 X 帳戶</a>}
        {connection.state==='unavailable'&&<button type="button" disabled={busy} onClick={()=>void loadOptions()}>重新檢查連線</button>}
      </div>}
      <label className="ax-thread-label">對話<select aria-label="Agent X 對話" value={threadId||''} disabled={busy} onChange={e=>void selectThread(e.target.value)}><option value="">新對話</option>{threads.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
      <div className="ax-conversation" role="region" tabIndex={0} aria-busy={busy} aria-label="Agent X conversation">
        {!answer&&!message&&!history.length&&<div className="ax-welcome"><h2>你想搵返甚麼？</h2><p>引用收藏、連結項目，或把發現變成可驗證的行動。</p></div>}
        {history.map((item,i)=><p className={item.role==='user'?'ax-user-message':'ax-answer'} key={i}>{item.text}</p>)}
        {message&&<p className="ax-user-message">{message}</p>}
        {error&&<p className="ax-error" role="alert">{error}</p>}
        {answer&&<><p className="ax-answer">{answer.answer}</p><EvidenceStrip evidence={answer.evidence} onOpenEvidence={()=>changeOpen(false)}/><div className="ax-actions">{answer.actions.map((action,i)=>action.state==='verified'?<p key={i}>{action.label} ✓</p>:<button type="button" key={i} disabled={busy||!online} onClick={()=>setPreview(action)}>{action.label} →</button>)}</div></>}
        {preview&&<div className="ax-action-preview"><b>確認儲存至 Bookmark Pilot</b><p>{preview.tool}</p><pre>{JSON.stringify(preview.input,null,2)}</pre><button disabled={busy||!online} onClick={()=>void submit('儲存已確認的 Bookmark Pilot 操作','action',preview)}>確認儲存</button><button onClick={()=>setPreview(undefined)}>返回</button></div>}
        <RunProgress answer={answer} busy={busy}/>
      </div>
      <AgentXComposer key={draft.revision} initialMessage={draft.message} initialSkill={draft.skill} onDraftChange={(message,skill)=>{composerDraft.current={message,skill};}} online={online} busy={busy} context={context} setContext={setContext} options={options} onSubmit={(text,skill)=>void submit(text,skill)} onCancel={()=>void cancel()}/>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}
