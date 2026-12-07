'use client';
import { useState, type FormEvent } from 'react';
import { ContextPicker } from './context-picker';
import { SkillPicker } from './skill-picker';
import type { ContextRef } from '../../../lib/agent-x/contracts';
export function AgentXComposer({ online,busy,context,setContext,options,onSubmit,onCancel,initialMessage='',initialSkill,onDraftChange }:{online:boolean;busy:boolean;context:ContextRef[];
  setContext:(refs:ContextRef[])=>void;options:ContextRef[];onSubmit:(message:string,skill?:string)=>void;onCancel:()=>void;initialMessage?:string;initialSkill?:string;onDraftChange?:(message:string,skill?:string)=>void}) {
  const [message,setMessage]=useState(initialMessage); const [skill,setSkill]=useState<string|undefined>(initialSkill); const [picker,setPicker]=useState<'context'|'skill'|null>(null);
  function submit(e:FormEvent) { e.preventDefault();if(message.trim()&&!busy) { onSubmit(message.trim(),skill);setMessage('');onDraftChange?.('',skill); } }
  return <form className="ax-composer" onSubmit={submit}>
    <div className="ax-context-chips" role="group" aria-label="已附加 context">{context.map((ref,index)=><span className="ax-context-chip" key={ref.type+':'+ref.id}><span>@{ref.type} · {ref.label || ref.id}</span><button type="button" aria-label={'移除 context '+(ref.label || ref.id)} onClick={()=>setContext(context.filter((_,i)=>i!==index))}>×</button></span>)}
      {skill&&<span className="ax-context-chip">/{skill}<button type="button" aria-label="移除 skill" onClick={()=>{setSkill(undefined);onDraftChange?.(message,undefined);}}>×</button></span>}
    </div>
    {picker==='context'&&<ContextPicker options={options} onSelect={ref=>{if(context.length<12&&!context.some(c=>c.type===ref.type&&c.id===ref.id)) setContext([...context,ref]);setPicker(null);}} />}
    {picker==='skill'&&<SkillPicker onSelect={command=>{setSkill(command);onDraftChange?.(message,command);setPicker(null);}} />}
    <label className="ax-message-label" htmlFor="ax-message">向 Agent X 提問</label>
    <textarea id="ax-message" rows={3} maxLength={4000} value={message} disabled={busy} placeholder="我之前 save 過邊啲 agent memory ideas？" onChange={e=>{setMessage(e.target.value);onDraftChange?.(e.target.value,skill);if(e.target.value==='@') {setMessage('');setPicker('context');} if(e.target.value==='/') {setMessage('');setPicker('skill');}}} />
    <div className="ax-composer-toolbar"><span className="ax-mode">{online ? 'Online' : 'Local recall · 離線'}</span><button type="button" aria-label="選擇 @ context" aria-expanded={picker==='context'} onClick={()=>setPicker(picker==='context'?null:'context')}>@ context</button><button type="button" aria-label="選擇 / skill" aria-expanded={picker==='skill'} onClick={()=>setPicker(picker==='skill'?null:'skill')}>/ skill</button>{busy?<button type="button" onClick={onCancel}>取消</button>:<button className="ax-submit" type="submit" disabled={!message.trim()}>Ask X ↗</button>}</div>
  </form>;
}
