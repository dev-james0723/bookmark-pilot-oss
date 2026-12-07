import { vaultNeighborhood, type VaultGraph, type VaultNode } from './obsidian-graph';
export type NativeSelection={seq:number;nodeId?:string;outsideScope?:true;appWindow?:true};
export type NativeGraphControl={id:string;label:string;kind:'text'|'range'|'checkbox'|'color'|'select';value:string;min?:number;max?:number;step?:number;options?:Array<{value:string;label:string}>};
export type NativeFrame={lease:string;frame:number;width:number;height:number;image:string;scope?:'graph'|'window';capturedAt?:number;captureMs?:number;presentation?:boolean;method?:'compositor'|'canvas';controls?:NativeGraphControl[];selections:NativeSelection[];cursor:number};
export type NativeViewStatus={available:boolean;active:boolean;lease?:string;reason?:string;phase?:'idle'|'starting'|'live'|'stalled';expiresInMs?:number;scope?:'graph'|'window';transport?:'binary-v1'|'h264-v1';method?:'compositor'|'canvas'};
export type NativePointer={
  lease:string;
  frame:number;
  kind:'down'|'move'|'up'|'cancel'|'wheel'|'tap'|'key'|'text';
  x?:number;
  y?:number;
  deltaX?:number;
  deltaY?:number;
  button?:'left'|'right'|'middle';
  clickCount?:number;
  modifiers?:Array<'shift'|'control'|'alt'|'meta'>;
  key?:string;
  text?:string;
};
export function relatedPosts(graph:VaultGraph|null,node:VaultNode):VaultNode[]{
  if(!graph)return [];
  const counts=new Map<string,number>();
  for(const n of graph.nodes)if(n.postId)counts.set(n.postId,(counts.get(n.postId)||0)+1);
  return vaultNeighborhood(graph,node.id,1).nodes.filter(n=>n.id!==node.id&&n.postId&&counts.get(n.postId)===1).sort((a,b)=>a.title.localeCompare(b.title));
}
export function uniquePostForNode(graph:VaultGraph|null,node:VaultNode):string|undefined{
  if(!graph||!node.postId)return;
  return graph.nodes.filter(n=>n.postId===node.postId).length===1?node.postId:undefined;
}
export function normalizedPoint(rect:{left:number;top:number;width:number;height:number},clientX:number,clientY:number){
  if(rect.width<=0||rect.height<=0||![clientX,clientY].every(Number.isFinite))return null;
  const x=(clientX-rect.left)/rect.width,y=(clientY-rect.top)/rect.height;
  return {x:Math.max(0,Math.min(1,x)),y:Math.max(0,Math.min(1,y))};
}
