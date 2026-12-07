'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Desktop, Moon, Sun, X } from '@phosphor-icons/react';

type Appearance = 'system' | 'light' | 'dark';
const key = 'bookmark-pilot-appearance';
const eventName = 'bookmark-pilot:appearance';
function subscribe(notify: () => void) {
  window.addEventListener('storage', notify);
  window.addEventListener(eventName, notify);
  return () => { window.removeEventListener('storage', notify); window.removeEventListener(eventName, notify); };
}
function snapshot(): Appearance {
  try { const value = localStorage.getItem(key); return value === 'light' || value === 'dark' ? value : 'system'; }
  catch { return 'system'; }
}
const serverSnapshot = (): Appearance => 'system';

export function AppearanceMenu() {
  const current = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const [temporary, setTemporary] = useState<Appearance | null>(null);
  const selected = temporary ?? current;
  useEffect(() => { document.documentElement.dataset.pilotTheme = selected; }, [selected]);
  function select(value: Appearance) {
    try { localStorage.setItem(key, value); setTemporary(null); } catch { setTemporary(value); }
    window.dispatchEvent(new Event(eventName));
  }
  const Icon = selected === 'light' ? Sun : selected === 'dark' ? Moon : Desktop;
  return <Dialog.Root>
    <Dialog.Trigger className="pilot-icon-button" aria-label="顯示模式" title="顯示模式"><Icon size={18} aria-hidden="true" /></Dialog.Trigger>
    <Dialog.Portal><Dialog.Overlay className="pilot-overlay" /><Dialog.Content className="pilot-dialog pilot-appearance-dialog">
      <div className="pilot-dialog-heading"><Dialog.Title>顯示模式</Dialog.Title><Dialog.Close className="pilot-icon-button" aria-label="關閉顯示設定"><X size={18} aria-hidden="true" /></Dialog.Close></div>
      <Dialog.Description>只更改這部裝置的顯示方式，不影響收藏或分析。</Dialog.Description>
      <div className="pilot-appearance-options">
        {([{ id: 'system', label: '跟隨系統', icon: Desktop }, { id: 'light', label: '淺色', icon: Sun }, { id: 'dark', label: '深色', icon: Moon }] as const).map(({ id, label, icon: ChoiceIcon }) =>
          <Dialog.Close asChild key={id}><button type="button" className="pilot-button" aria-pressed={selected === id} onClick={() => select(id)}><ChoiceIcon size={18} aria-hidden="true" />{label}</button></Dialog.Close>)}
      </div>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}
