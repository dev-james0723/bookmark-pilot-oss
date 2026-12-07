import { normalizePage } from './domain';
import { fetchBookmarksPage, refreshAccessToken } from './x-oauth';
import {
  getStoredConnection,
  saveStoredConnection,
  getSyncState,
  saveSyncState,
  upsertBookmarks,
  type SyncState,
} from './store';

export const syncPageSize = 100;

export function isDetroitFiveAM(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Detroit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  return parts.find(part => part.type === 'hour')?.value === '05';
}

export function syncStateStarted(
  state: SyncState,
  startedAt: string,
): SyncState {
  return {
    ...state,
    last_started_at: startedAt,
    last_error: null,
  };
}

export function syncStateSucceeded(
  state: SyncState,
  input: {
    cursor: string | null;
    complete: boolean;
    finishedAt: string;
    changed: number;
  },
): SyncState {
  return {
    ...state,
    cursor: input.complete ? null : input.cursor,
    bootstrap_complete: state.bootstrap_complete || input.complete,
    last_completed_at: input.complete ? input.finishedAt : state.last_completed_at,
    last_success_at: input.finishedAt,
    last_error: null,
    synced_count: (state.synced_count ?? 0) + input.changed,
  };
}

export function syncStateFailed(
  state: SyncState,
  cursor: string | null,
  error: unknown,
): SyncState {
  return {
    ...state,
    cursor,
    last_error: error instanceof Error ? error.message : 'SYNC_FAILED',
  };
}

type SyncOptions = {
  maxPages: number;
  continueBootstrap: boolean;
};

export async function runFullSync(options: SyncOptions) {
  const connection = await getStoredConnection();
  if (!connection) throw new Error('X_CONNECTION_NOT_STORED');

  let token = connection.token;
  if (token.expiresAt <= Date.now() + 60_000) {
    const clientId = process.env.X_CLIENT_ID;
    const clientSecret = process.env.X_CLIENT_SECRET;
    if (!clientId || !clientSecret) throw new Error('X_CONFIG_REQUIRED');
    if (!token.refreshToken) throw new Error('X_REFRESH_TOKEN_REQUIRED');

    token = await refreshAccessToken(
      token.refreshToken,
      clientId,
      clientSecret,
    );
    await saveStoredConnection({
      ...connection,
      token,
    });
  }

  const storedState = await getSyncState();
  let activeState = syncStateStarted(storedState, new Date().toISOString());
  let cursor = options.continueBootstrap && !activeState.bootstrap_complete
    ? activeState.cursor
    : null;
  let processed = 0;
  let insertedOrChanged = 0;
  let pages = 0;
  let complete = false;
  let stopOnStablePage = !cursor && activeState.bootstrap_complete;

  await saveSyncState(activeState);

  try {
    while (pages < options.maxPages) {
      const payload = await fetchBookmarksPage(
        token.accessToken,
        connection.userId,
        cursor,
        syncPageSize,
      );
      const normalized = normalizePage(payload, new Date().toISOString());
      const result = await upsertBookmarks(normalized.items);
      processed += normalized.items.length;
      insertedOrChanged += result.changed;
      pages += 1;
      cursor = normalized.next;

      if (stopOnStablePage && result.changed === 0) {
        complete = true;
        cursor = null;
        break;
      }
      if (!cursor) {
        complete = true;
        break;
      }
      stopOnStablePage = false;
    }

    const finishedAt = new Date().toISOString();
    activeState = syncStateSucceeded(activeState, {
      cursor,
      complete,
      finishedAt,
      changed: insertedOrChanged,
    });
    await saveSyncState(activeState);

    if (process.env.BOOKMARK_AGENT_X_PROACTIVE_ENABLED === '1') {
      const { emitAgentXEvent } = await import('./agent-x/server-events');
      await emitAgentXEvent({ type: 'x.sync.completed' }).catch(() => undefined);
    }
    return {
      pages,
      processed,
      changed: insertedOrChanged,
      complete,
      cursorRemaining: !!cursor && !complete,
    };
  } catch (error) {
    activeState = syncStateFailed(activeState, cursor, error);
    await saveSyncState(activeState);
    throw error;
  }
}
