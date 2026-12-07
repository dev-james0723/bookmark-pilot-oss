'use client';
import { ArrowUpRight } from '@phosphor-icons/react';
import type { ContextRef } from '../../../lib/agent-x/contracts';
export function AskXContextButton({context,label='Ask X'}:{context:ContextRef[];label?:string}) {
  return <button type="button" className="ax-page-button" onClick={()=>window.dispatchEvent(new CustomEvent('bookmark-pilot:ask-x',{detail:context}))}><span>{label}</span><ArrowUpRight size={14} aria-hidden="true" /></button>;
}
