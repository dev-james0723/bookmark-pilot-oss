'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BookmarkReader } from '../library/bookmark-detail-dialog';
import type { LibraryBookmark } from '../library/library-client';
import type { FocusSignal } from '../../../lib/taxonomy';
import type { VaultNode } from '../../../lib/obsidian-graph';

type ReaderData={bookmark:LibraryBookmark;focus:FocusSignal[]};
export type GraphSelection={node:VaultNode|null;postId?:string;related:VaultNode[];reason?:string};
export function GraphPostDrawer({selection,onClose,onPost}:{selection:GraphSelection;onClose:()=>void;onPost:(node:VaultNode)=>void}){
  const postId=selection.postId;
  const [result,setResult]=useState<ReaderData|null>(null);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    if(!postId)return;
    const controller=new AbortController();
    void fetch('/api/library/bookmark?id='+encodeURIComponent(postId),{credentials:'same-origin',cache:'no-store',signal:controller.signal})
      .then(async res=>{if(res.status===404)throw new Error('未喺收藏庫搵到呢篇原帖。');if(!res.ok)throw new Error('未能載入收藏，請重試。');const value=await res.json();if(value.bookmark?.id!==postId||!Array.isArray(value.focus))throw new Error('收藏資料不符。');return value as ReaderData;})
      .then(data=>{if(!controller.signal.aborted)setResult(data);})
      .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'未能載入收藏。');});
    return()=>controller.abort();
  },[postId,retry]);
  useEffect(()=>{
    function escape(e:KeyboardEvent){if(e.key==='Escape'&&!e.defaultPrevented&&!document.querySelector('[role="dialog"][data-state="open"]')){e.preventDefault();onClose();}}
    document.addEventListener('keydown',escape);
    return()=>document.removeEventListener('keydown',escape);
  },[onClose]);
  return <aside className="bp-graph-drawer" role="region" aria-label="關係圖收藏預覽">
    <div className="bp-graph-drawer-bar">
      <strong>{postId?'收藏預覽':'知識節點'}</strong>
      {postId&&<Link className="pilot-button" href={'/library?bookmark='+encodeURIComponent(postId)}>開啟收藏頁</Link>}
      <button type="button" className="pilot-button" onClick={onClose} aria-label="關閉收藏預覽">×</button>
    </div>
    {postId?(result?<BookmarkReader bookmark={result.bookmark} focus={result.focus} onClose={onClose}/>:
      <div className="bp-graph-drawer-empty" role="status">{error?<><p>{error}</p><button className="pilot-button" onClick={()=>{setError('');setRetry(n=>n+1);}}>重試</button><Link href={'/library?bookmark='+encodeURIComponent(postId)}>前往收藏庫</Link></>:<p>正在載入原帖及分析…</p>}</div>):
      <div className="bp-graph-drawer-empty"><h2>{selection.node?.title||'Obsidian 節點'}</h2>
        <p>{selection.reason||'呢個節點冇唯一對應 X 原帖。以下係原生 Wikilinks 直接連結嘅收藏。'}</p>
        {selection.related.length?<div className="bp-graph-related">{selection.related.map(node=><button key={node.id} className="pilot-row" onClick={()=>onPost(node)}><strong>{node.title}</strong><span>預覽原帖 →</span></button>)}</div>:<p>目前未有可驗證嘅直接相關 X 收藏。</p>}
      </div>}
  </aside>;
}
