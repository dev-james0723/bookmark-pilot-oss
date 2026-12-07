'use client';
import { useState } from 'react';
import { contextProviders } from '../../../lib/agent-x/context';
import type { ContextRef } from '../../../lib/agent-x/contracts';
export function ContextPicker({ options, onSelect }: { options:ContextRef[]; onSelect:(ref:ContextRef)=>void }) {
  const [type,setType]=useState<ContextRef['type']>('bookmark'); const [query,setQuery]=useState('');
  return <div className="ax-picker" role="group" aria-label="Context picker">
    <label>Context 類型<select value={type} onChange={e=>setType(e.target.value as ContextRef['type'])}>{contextProviders.map(p=><option key={p.type} value={p.type}>{p.label}</option>)}</select></label>
    <label>搜尋 context<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="標題、項目或 tag" /></label>
    <div className="ax-picker-options">{options.filter(r=>r.type===type && (!query || (r.label || r.id).toLowerCase().includes(query.toLowerCase()))).slice(0,12).map(r=><button type="button" key={r.type+':'+r.id} onClick={()=>onSelect(r)}>{r.label || r.id}</button>)}</div>
    {!options.length && <p>未載入可用 context。離線時只顯示已快取項目。</p>}
  </div>;
}
