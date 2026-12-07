'use client';
import { skillCommands } from '../../../lib/agent-x/capability-registry';
export function SkillPicker({ onSelect }:{onSelect:(command:string)=>void}) {
  return <div className="ax-picker ax-skill-picker" role="group" aria-label="Skill picker">{skillCommands.map(c=><button type="button" key={c.id} onClick={()=>onSelect(c.command)} title={c.description}>/{c.command}</button>)}</div>;
}
