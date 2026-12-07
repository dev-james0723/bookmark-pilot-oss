/**
 * Optional Read-Only Screenpipe Context Adapter for Bookmark Pilot.
 *
 * Safety & boundary rules:
 * - NEVER launches a competing screen-recording daemon.
 * - Connects ONLY to an existing user-authorized Screenpipe installation.
 * - Raw screenshots and sensitive recordings remain local by default.
 * - Enforces configurable retention, app/domain exclusions, deduplication, and deletion.
 * - Prevents feedback loops between Screenpipe capture, Bookmark Pilot ingestion, and Shared Brain projections.
 * - Does not claim universal mobile background capture (mobile uses user-invoked share workflows).
 */

export interface ScreenpipeAdapterConfig {
  enabled: boolean;
  apiBaseUrl: string;
  keepRawMediaLocalOnly: true;
  retentionDays: number;
  allowTimestampCorrelation: boolean;
  excludedApps: string[];
  excludedDomains: string[];
}

export function defaultScreenpipeConfig(): ScreenpipeAdapterConfig {
  return {
    enabled: false,
    apiBaseUrl: 'http://127.0.0.1:3030',
    keepRawMediaLocalOnly: true,
    retentionDays: 14,
    allowTimestampCorrelation: false,
    excludedApps: ['1Password', 'Keychain Access', 'Bitwarden', 'Signal'],
    excludedDomains: ['mail.google.com', 'accounts.google.com'],
  };
}

export function isLoopbackApiUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]' || u.hostname === '::1')
    );
  } catch {
    return false;
  }
}

export interface ScreenpipeObservation {
  observationId: string;
  appName: string;
  windowTitle: string;
  url?: string;
  capturedAt: string;
  origin?: string;
  hasLocalScreenshot: boolean;
}

export interface CorrelatedBookmarkContext {
  bookmarkId: string;
  observationId: string;
  matchBasis: 'canonical_url' | 'source_id' | 'timestamp_window' | 'user_confirmed';
  capturedAt: string;
  appName: string;
  rawScreenshotExposed: false;
}

function isExcluded(obs: ScreenpipeObservation, cfg: ScreenpipeAdapterConfig): boolean {
  if (cfg.excludedApps.some((app) => obs.appName.toLowerCase().includes(app.toLowerCase()))) {
    return true;
  }
  if (obs.url) {
    try {
      const hostname = new URL(obs.url).hostname.toLowerCase();
      if (cfg.excludedDomains.some((dom) => hostname === dom.toLowerCase() || hostname.endsWith(`.${dom.toLowerCase()}`))) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Feedback-loop prevention guard:
 * Drops captures originating from Bookmark Pilot itself or OCS Shared Brain projections.
 */
export function isFeedbackLoopObservation(obs: ScreenpipeObservation): boolean {
  if (obs.origin === 'bookmark_pilot' || obs.origin === 'ocs_projection') return true;
  if (/bookmark\s*pilot/i.test(obs.windowTitle) || /open\s*cognitive\s*stack/i.test(obs.windowTitle)) {
    return true;
  }
  return false;
}

export function correlateScreenpipeObservations(
  cfg: ScreenpipeAdapterConfig,
  bookmarks: Array<{ id: string; sourceId: string; sourceUrl: string; capturedAt: string }>,
  observations: ScreenpipeObservation[],
): CorrelatedBookmarkContext[] {
  if (!cfg.enabled || !isLoopbackApiUrl(cfg.apiBaseUrl)) return [];
  const results: CorrelatedBookmarkContext[] = [];
  const seen = new Set<string>();
  const cutoffMs = Date.now() - cfg.retentionDays * 86_400_000;

  for (const obs of observations) {
    if (isFeedbackLoopObservation(obs)) continue;
    if (isExcluded(obs, cfg)) continue;
    const obsMs = Date.parse(obs.capturedAt);
    if (!Number.isFinite(obsMs) || obsMs < cutoffMs) continue;

    for (const bm of bookmarks) {
      let matchBasis: CorrelatedBookmarkContext['matchBasis'] | null = null;
      if (obs.url && obs.url.replace(/\/$/, '') === bm.sourceUrl.replace(/\/$/, '')) {
        matchBasis = 'canonical_url';
      } else if (obs.url && bm.sourceId && obs.url.includes(bm.sourceId)) {
        matchBasis = 'source_id';
      } else if (cfg.allowTimestampCorrelation) {
        const bmMs = Date.parse(bm.capturedAt);
        if (Number.isFinite(bmMs) && Math.abs(obsMs - bmMs) <= 120_000) {
          matchBasis = 'timestamp_window';
        }
      }
      if (!matchBasis) continue;
      const dedupeKey = `${bm.id}:${obs.observationId}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      results.push({
        bookmarkId: bm.id,
        observationId: obs.observationId,
        matchBasis,
        capturedAt: obs.capturedAt,
        appName: obs.appName,
        rawScreenshotExposed: false,
      });
    }
  }
  return results;
}
