'use client';
import type { AgentXAnswer } from '../../../lib/agent-x/contracts';
const labels:Record<string,string>={OWNER_SIGN_IN_REQUIRED:'連接 X 帳戶後可使用完整的收藏庫對話',GATEWAY_SECRET_NOT_BOUND:'Gateway 尚未綁定',GATEWAY_OIDC_UNAVAILABLE:'Gateway 伺服器認證暫時不可用',GATEWAY_OIDC_ENDPOINT_INVALID:'Gateway 端點設定無效',MODEL_STEP_FAILED:'雲端回應失敗；以下提供已找到的收藏證據',MODEL_OUTPUT_INVALID:'雲端回覆格式未通過驗證；以下提供收藏證據',AGENT_X_DISABLED:'雲端 Agent X 未啟用',MODEL_NOT_CONFIGURED:'模型未設定',CURRENT_WEB_RESEARCH_UNAVAILABLE:'未進行即時網頁研究',MUTATIONS_DISABLED:'寫入功能未啟用',EVIDENCE_NOT_RETRIEVED:'模型引用未通過驗證',RUN_INTERRUPTED:'執行中斷；不會自動重試'};
export function RunProgress({ answer,busy }:{answer?:AgentXAnswer;busy:boolean}) {
  if(busy) return <p className="ax-run-status" role="status">Agent X 正在檢索與處理…</p>;
  if(!answer) return null;
  return <div className="ax-run-status"><p role="status">{answer.mode==='cloud'?'Cloud':answer.mode==='local-recall'?'Local recall':'Retrieval only'} · {answer.run.status}</p>
    {answer.library&&<p>收藏庫：已載入 {answer.library.loaded}/{answer.library.totalStored ?? '總數未確認'} · {answer.library.complete?'清單已完整讀取':'清單未完整讀取'} · 最後成功同步：{answer.library.lastSuccessAt || '未確認'}{answer.library.stale?' · 同步資料已過期；最新收藏未確認':''}</p>}
    {answer.limitations.map(code=><p key={code}>{labels[code]||code}</p>)}
    <details><summary>What Agent X used</summary><p>{answer.route.provider} · {answer.route.model || '無雲端模型'}</p><p>{answer.route.reason}</p><code>{answer.run.traceId}</code><ol>{answer.events.map(event=><li key={event.seq}>{event.tool || event.specialist || 'Agent X'} · {event.type}{event.outcome?' · '+event.outcome:''}</li>)}</ol></details>
  </div>;
}
