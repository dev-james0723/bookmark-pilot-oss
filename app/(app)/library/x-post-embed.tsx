'use client';

import Script from 'next/script';
import { useCallback, useEffect, useRef, useState } from 'react';
import { canonicalXPostUrl, xPostId } from '../../../lib/x-embed';

declare global {
  interface Window {
    twttr?: {
      widgets?: {
        load: (element?: HTMLElement) => void;
        createTweet: (id: string, element: HTMLElement, options?: {
          align?: 'left' | 'center' | 'right';
          conversation?: 'none' | 'all';
          dnt?: boolean;
          theme?: 'light' | 'dark';
        }) => Promise<HTMLElement | undefined>;
      };
    };
  }
}

type Props = { sourceUrl: string; author: string; text: string };

export function XPostEmbed({ sourceUrl, author, text }: Props) {
  const id = xPostId(sourceUrl);
  const canonical = id ? canonicalXPostUrl(id) : null;
  const hostRef = useRef<HTMLDivElement>(null);
  const renderKey = useRef(0);
  const renderingRef = useRef(false);
  const renderedIdRef = useRef<string | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const retryScriptRef = useRef<HTMLScriptElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  const fail = useCallback(() => {
    ++renderKey.current;
    renderingRef.current = false;
    renderedIdRef.current = null;
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    retryScriptRef.current?.remove();
    retryScriptRef.current = null;
    hostRef.current?.replaceChildren();
    setStatus('failed');
  }, []);

  const renderTweet = useCallback(async () => {
    const host = hostRef.current;
    const widgets = window.twttr?.widgets;
    if (!id || !host || renderingRef.current) return;
    if (!widgets?.createTweet) { fail(); return; }
    if (renderedIdRef.current === id && host.querySelector('iframe')) {
      setStatus('ready');
      return;
    }
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    renderingRef.current = true;
    const key = ++renderKey.current;
    setStatus('loading');
    // Each attempt has its own mount. A stale widget result cannot overwrite a retry.
    const mount = document.createElement('div');
    host.replaceChildren(mount);
    timeoutRef.current = window.setTimeout(() => { if (key === renderKey.current) fail(); }, 10000);
    try {
      const frame = await widgets.createTweet(id, mount, {
        align: 'center', conversation: 'none', dnt: true, theme: 'light',
      });
      if (key !== renderKey.current) return;
      if (!frame) { fail(); return; }
      renderedIdRef.current = id;
      setStatus('ready');
    } catch {
      if (key === renderKey.current) fail();
    } finally {
      if (key === renderKey.current) {
        renderingRef.current = false;
        if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      }
    }
  }, [id, fail]);

  useEffect(() => {
    if (!canonical) return;
    const generation = renderKey;
    // The provider needs the mounted container's layout before creating its frame.
    const frame = window.requestAnimationFrame(() => {
      if (window.twttr?.widgets?.createTweet) void renderTweet();
      else timeoutRef.current = window.setTimeout(fail, 10000);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      ++generation.current;
      renderingRef.current = false;
      renderedIdRef.current = null;
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      retryScriptRef.current?.remove();
      retryScriptRef.current = null;
    };
  }, [canonical, renderTweet, fail]);

  function retry() {
    if (window.twttr?.widgets?.createTweet) { void renderTweet(); return; }
    if (retryScriptRef.current) return;
    setStatus('loading');
    const script = document.createElement('script');
    script.src = 'https://platform.twitter.com/widgets.js';
    script.async = true;
    retryScriptRef.current = script;
    script.onload = () => { script.remove(); retryScriptRef.current = null; void renderTweet(); };
    script.onerror = fail;
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(fail, 10000);
    document.head.appendChild(script);
  }

  if (!canonical) return <Fallback sourceUrl={sourceUrl} author={author} text={text} />;

  return <div className="x-embed-shell" data-x-embed-status={status}>
    <Script src="https://platform.twitter.com/widgets.js" strategy="afterInteractive"
      onReady={() => void renderTweet()} onError={fail} />
    {status === 'loading' && <div className="x-embed-loading" role="status">正在載入 X 官方原帖…</div>}
    <div ref={hostRef} className="x-embed-host" hidden={status === 'failed'} />
    {status === 'failed' && <>
      <p className="pilot-source-notice" role="status">原帖暫時未能載入。以下為已儲存的內容。</p>
      <Fallback sourceUrl={canonical} author={author} text={text} />
      <button type="button" className="pilot-button pilot-source-retry" onClick={retry}>重試原帖</button>
    </>}
    {status !== 'failed' && <details className="pilot-source-saved">
      <summary>已儲存的原文</summary>
      <p>{text || '這項收藏沒有已儲存的原文。'}</p>
      <a href={canonical} target="_blank" rel="noreferrer">到 X 查看原帖</a>
    </details>}
    <noscript><a href={canonical}>到 X 查看原帖</a></noscript>
  </div>;
}

function Fallback({ sourceUrl, author, text }: Props) {
  return <div className="x-embed-fallback">
    <strong>{author ? '@' + author : '已儲存的 X 帖文'}</strong>
    <p>{text || '這項收藏沒有已儲存的原文。可以開啟來源連結查看。'}</p>
    <a href={sourceUrl} target="_blank" rel="noreferrer">開啟原帖</a>
  </div>;
}
