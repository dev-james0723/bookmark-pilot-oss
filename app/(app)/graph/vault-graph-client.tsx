'use client';
import { useCallback,useMemo,useState } from 'react';
import { NativeBridgePanel,useNativeBridge } from './native-bridge-panel';
import { NativeGraphViewport } from './native-graph-viewport';
import { GraphPostDrawer,type GraphSelection } from './graph-post-drawer';
import { uniquePostForNode,relatedPosts,type NativeSelection } from '../../../lib/obsidian-native-view-contract';
import type { VaultNode } from '../../../lib/obsidian-graph';
import './vault-graph.css';

export function ObsidianGraphClient({requestedPost}:{requestedPost:string}){
  const native=useNativeBridge(),graph=native.info?native.graph:null;
  const [selection,setSelection]=useState<GraphSelection|null>(requestedPost?{node:null,postId:requestedPost,related:[]}:null);
  const [query,setQuery]=useState('');
  const close=useCallback(()=>setSelection(null),[]);
  const choose=useCallback((node:VaultNode)=>{
    const id=uniquePostForNode(graph,node);
    setSelection({node,postId:id,related:relatedPosts(graph,node),...(node.postId&&!id?{reason:'有多份 Obsidian 筆記對應同一篇 X 收藏；請先解決重複映射。'}:{})});
  },[graph]);
  const onSelection=useCallback((event:NativeSelection)=>{
    if(event.appWindow&&event.outsideScope){setSelection(null);return;}
    if(event.outsideScope){setSelection({node:null,related:[],reason:'呢個原生節點不在已授權嘅 Social Intelligence 範圍；唔會讀取私人筆記。'});return;}
    const node=graph?.nodes.find(n=>n.id===event.nodeId);
    if(event.appWindow&&!node?.postId){setSelection(null);return;}
    if(node)choose(node);
    else setSelection({node:null,related:[],reason:'Obsidian 已選取筆記，但目前未有已驗證嘅收藏映射。可重新讀取 Graph 索引。'});
  },[graph,choose]);
  const results=useMemo(()=>graph?.nodes.filter(n=>!query.trim()||n.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).sort((a,b)=>(Number(!!b.postId)-Number(!!a.postId))||a.title.localeCompare(b.title))||[],[graph,query]);
  return <div className="obsidian-graph">
    <NativeGraphViewport connected={!!native.connection&&!!native.info} onSelection={onSelection}/>
    <details className="bp-graph-connect" open={!native.info}><summary>Vault 連接與雙向同步</summary><NativeBridgePanel/></details>
    <section className="bp-graph-index" aria-label="原生筆記收藏索引">
      <div><h2>筆記與收藏索引</h2><p>原生 Obsidian 筆記嘅實際映射，唔係第二個 Graph。點擊任何一個已索引節點開啟收藏預覽或直接相關收藏。</p></div>
      <label>搜尋知識節點 <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="收藏、主題、項目…"/></label>
      {!graph?<p>連接 Vault 後會載入真實筆記索引。</p>:<><p>{graph.nodes.length} 個已索引節點 · {graph.edges.length} 條已解析 Wikilinks</p><div className="bp-graph-index-list">{results.map(node=><button type="button" key={node.id} className="pilot-row" onClick={()=>choose(node)}><strong>{node.title}</strong><span>{node.postId?'預覽收藏':'相關收藏'} →</span></button>)}</div>{!results.length&&<p>未有符合搜尋嘅節點。</p>}</>}
    </section>
    {selection&&<GraphPostDrawer key={selection.postId||selection.node?.id||selection.reason||'unmapped'} selection={selection} onClose={close} onPost={choose}/>}
  </div>;
}
