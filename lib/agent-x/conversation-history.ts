import type { AgentXAnswer } from './contracts';
import type { AgentHistoryMessage } from './session';

export function retainCompletedTurn(history:AgentHistoryMessage[],message:string,answer?:AgentXAnswer):AgentHistoryMessage[] {
  if(!answer||history.some(item=>item.answer?.run.runId===answer.run.runId))return history;
  return [...history,...(message?[{role:'user',text:message}]:[]),
    {role:'assistant',text:answer.answer,answer}].slice(-16);
}
