'use client';
import {useState,type FormEvent} from 'react';
import type {NativeGraphControl} from '../../../lib/obsidian-native-view-contract';

/** Render only the inputs actually present in the selected native Graph UI.
 * Values are sent to that same original control, never to another renderer. */
export function NativeGraphControls({controls,onSet}:{controls:NativeGraphControl[];onSet:(id:string,value:string)=>Promise<void>}){
  if(!controls.length)return null;
  return <details className="bp-native-controls"><summary>Obsidian 原生 Graph 設定（{controls.length}）</summary>
    <p>直接修改原生 Graph 當前可見嘅設定；要新增設定項目，先喺上方畫面打開原生設定區。</p>
    <div className="bp-native-control-list">{controls.map(control=><Control key={control.id+':'+control.value} control={control} onSet={onSet}/>)}</div>
  </details>;
}
function Control({control:c,onSet}:{control:NativeGraphControl;onSet:(id:string,value:string)=>Promise<void>}){
  const [value,setValue]=useState(c.value),[busy,setBusy]=useState(false);
  async function apply(e:FormEvent){e.preventDefault();setBusy(true);try{await onSet(c.id,value);}finally{setBusy(false);}}
  return <form className="bp-native-control" onSubmit={apply}>
    <label><span>{c.label}</span>
      {c.kind==='checkbox'?<input type="checkbox" checked={value==='true'} onChange={e=>setValue(String(e.target.checked))}/>:
        c.kind==='select'?<select value={value} onChange={e=>setValue(e.target.value)}>{c.options?.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>:
        <input type={c.kind==='range'?'range':c.kind==='color'?'color':'text'} value={value} min={c.min} max={c.max} step={c.step} maxLength={512} onChange={e=>setValue(e.target.value)}/>}
    </label>{c.kind==='range'&&<output>{value}</output>}
    <button className="pilot-button" disabled={busy||value===c.value}>套用</button>
  </form>;
}
