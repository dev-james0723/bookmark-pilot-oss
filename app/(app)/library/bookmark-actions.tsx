'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Bell, CheckSquare, NotePencil, PaperPlaneTilt, Plus } from '@phosphor-icons/react';
import './bookmark-reader.css';

export function BookmarkActions({ bookmarkId, author, title, project }: {
  bookmarkId: string;
  author?: string;
  title: string;
  project?: string;
  suggestedAction?: string;
}) {
  const id = useId();
  const decisionField = useRef<HTMLTextAreaElement>(null);
  const decisionTrigger = useRef<HTMLButtonElement>(null);
  const previousDecisionOpen = useRef(false);
  const requestInFlight = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const [decision, setDecision] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (decisionOpen) decisionField.current?.focus();
    else if (previousDecisionOpen.current) decisionTrigger.current?.focus();
    previousDecisionOpen.current = decisionOpen;
  }, [decisionOpen]);

  async function request(action: string, url: string, payload: object, success: string) {
    if (requestInFlight.current) return false;
    requestInFlight.current = true;
    setBusy(action);
    setMessage('');
    setFailed(false);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        setFailed(true);
        setMessage(response.status === 401 || response.status === 403
          ? '未能完成操作，請確認登入及權限後再試。'
          : '未能完成操作，請稍後重試。');
        return false;
      }
      setMessage(success);
      return true;
    } catch {
      setFailed(true);
      setMessage('連線中斷，未能確認操作結果。請先查看現有紀錄，再重試。');
      return false;
    } finally {
      requestInFlight.current = false;
      setBusy(null);
    }
  }

  async function create(actionType: 'implementation' | 'task' | 'send_to_agent') {
    const messages = {
      implementation: '已加入行動清單。',
      task: '已建立待辦行動。',
      send_to_agent: '已加入 Agent 行動清單，尚未執行。',
    };
    await request(actionType, '/api/actions', {
      bookmark_id: bookmarkId,
      action_type: actionType,
      target_project: project || null,
      notes: 'Created from Bookmark Pilot Library',
    }, messages[actionType]);
  }

  async function watch() {
    if (!author) return;
    await request('watch', '/api/watch', {
      source_type: 'x_author', source_key: author, label: '@' + author,
    }, '已加入作者監察。');
  }

  async function remember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision.trim()) return;
    const saved = await request('decision', '/api/decisions', {
      bookmark_id: bookmarkId, subject: title, decision: decision.trim(), reason,
    }, '決定已儲存。');
    if (saved) {
      setDecisionOpen(false);
      setDecision('');
      setReason('');
    }
  }

  return <div className="bookmark-actions pilot-reader-actions" aria-busy={!!busy}>
    <div className="pilot-action-buttons">
      <button className="pilot-button" type="button" disabled={!!busy} onClick={() => void create('implementation')}>
        <Plus size={16} aria-hidden="true" />{busy === 'implementation' ? '加入中…' : '採用這項資料'}
      </button>
      <button className="pilot-button" type="button" disabled={!!busy} onClick={() => void create('task')}>
        <CheckSquare size={16} aria-hidden="true" />{busy === 'task' ? '建立中…' : '建立待辦'}
      </button>
      <button className="pilot-button" type="button" disabled={!!busy} onClick={() => void create('send_to_agent')}>
        <PaperPlaneTilt size={16} aria-hidden="true" />{busy === 'send_to_agent' ? '加入中…' : '交給 Agent'}
      </button>
      {author && <button className="pilot-button" type="button" disabled={!!busy} onClick={() => void watch()}>
        <Bell size={16} aria-hidden="true" />{busy === 'watch' ? '儲存中…' : '監察 @' + author}
      </button>}
      <button ref={decisionTrigger} className="pilot-button" type="button" disabled={!!busy} aria-expanded={decisionOpen} aria-controls={id + '-decision'}
        onClick={() => setDecisionOpen(value => !value)}>
        <NotePencil size={16} aria-hidden="true" />記錄決定
      </button>
    </div>
    <p className="pilot-action-help">行動會加入現有清單；交給 Agent 後仍需按原有流程執行。</p>
    <form id={id + '-decision'} className="pilot-decision-form" hidden={!decisionOpen} onSubmit={remember}>
      <label htmlFor={id + '-conclusion'}>這項資料帶來甚麼決定？</label>
      <textarea ref={decisionField} id={id + '-conclusion'} required maxLength={1000} rows={3}
        disabled={busy === 'decision'} value={decision} onChange={event => setDecision(event.target.value)}
        placeholder="寫下結論或下一步" />
      <label htmlFor={id + '-reason'}>原因 <span>（選填）</span></label>
      <textarea id={id + '-reason'} maxLength={4000} rows={3} disabled={busy === 'decision'}
        value={reason} onChange={event => setReason(event.target.value)} />
      <div className="pilot-action-buttons">
        <button className="pilot-button pilot-button-primary" type="submit" disabled={!!busy || !decision.trim()}>
          {busy === 'decision' ? '儲存中…' : '儲存決定'}
        </button>
        <button className="pilot-button" type="button" disabled={!!busy} onClick={() => setDecisionOpen(false)}>取消</button>
      </div>
    </form>
    {message && <p className={'pilot-notice' + (failed ? ' is-error' : '')} role={failed ? 'alert' : 'status'}>{message}</p>}
  </div>;
}
