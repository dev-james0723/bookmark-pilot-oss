'use client';

import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';

export type AskLibraryEvidence = {
  bookmark_id: string; chunk_id?: string | null; title: string; source_url: string;
  internal_url?: string; timestamp_seconds?: number | null; why_relevant?: string;
  chunk_kind?: string; excerpt: string;
  published_at?: string | null; capture_coverage?: string;
};
type AskLibrarySession = { query: string; summary: string; answeredQuery: string; results: AskLibraryEvidence[]; library?: import('../../lib/library-inventory').LibraryStatus };
const emptySession: AskLibrarySession = { query: '', summary: '', answeredQuery: '', results: [] };
const SessionContext = createContext<{
  session: AskLibrarySession; setSession: Dispatch<SetStateAction<AskLibrarySession>>;
} | null>(null);

/** Lives with the shared shell so changing routes does not discard an active research session. */
export function WorkspaceSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState(emptySession);
  return <SessionContext.Provider value={{ session, setSession }}>{children}</SessionContext.Provider>;
}
export function useAskLibrarySession() {
  const shared = useContext(SessionContext);
  const [session, setSession] = useState(emptySession);
  return shared ?? { session, setSession };
}
