// Portable JSONB contract shared by the edge writer and the UI. No runtime dependencies.
export const WATCH_ANALYSIS_VERSION = 4;
export const SIGNAL_KEYS = [
  'information_density', 'novelty', 'actionability', 'key_insight',
  'evidence_or_demo', 'surprise', 'standalone_clarity', 'redundancy_penalty',
] as const;
export type WatchLabel = 'must_watch' | 'high_value' | 'useful' | 'skim';
export type VideoMoment = {
  timestamp: string;
  title: string;
  detail?: string;
  thumbnail_path?: string;
  start_seconds?: number;
  end_seconds?: number;
  watch_value?: number;
  watch_label?: WatchLabel;
  why_watch?: string;
  rank?: number;
  for_you_score?: number;
  why_for_you?: string;
  score_signals?: Record<typeof SIGNAL_KEYS[number], number>;
};

export function watchLabel(score: number): WatchLabel {
  return score >= 90 ? 'must_watch' : score >= 75 ? 'high_value' : score >= 55 ? 'useful' : 'skim';
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Reject invalid new scores rather than manufacturing replacement analysis. Legacy rows stay valid. */
export function validateVideoMoments(value: unknown, version = 1, duration?: number | null): VideoMoment[] {
  if (!Array.isArray(value)) {
    if (version >= WATCH_ANALYSIS_VERSION) throw new Error('video-moments-array-required');
    return [];
  }
  if (value.length > 12) throw new Error('too-many-video-moments');
  const rows = value.map((raw): VideoMoment => {
    if (!raw || typeof raw !== 'object' || typeof raw.timestamp !== 'string'
      || !/^\d+(?::[0-5]?\d){0,2}(?:\.\d+)?$/.test(raw.timestamp)
      || typeof raw.title !== 'string' || !raw.title.trim()) throw new Error('invalid-video-moment');
    const row: VideoMoment = { timestamp: raw.timestamp, title: raw.title };
    for (const key of ['detail', 'thumbnail_path', 'why_watch', 'why_for_you'] as const) {
      if (raw[key] != null) {
        if (typeof raw[key] !== 'string') throw new Error('invalid-' + key);
        row[key] = raw[key];
      }
    }
    for (const key of ['start_seconds', 'end_seconds'] as const) {
      if (raw[key] != null) {
        if (!finite(raw[key]) || raw[key] < 0 || (duration && raw[key] > duration)) throw new Error('invalid-' + key);
        row[key] = raw[key];
      }
    }
    const start = row.start_seconds ?? row.timestamp.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
    if (row.end_seconds != null && row.end_seconds <= start) throw new Error('invalid-moment-range');
    for (const key of ['watch_value', 'for_you_score'] as const) {
      if (raw[key] != null) {
        if (!finite(raw[key]) || !Number.isInteger(raw[key]) || raw[key] < 0 || raw[key] > 100) throw new Error('invalid-' + key);
        row[key] = raw[key];
      }
    }
    if (row.watch_value != null) row.watch_label = watchLabel(row.watch_value);
    if (raw.rank != null) {
      if (!Number.isInteger(raw.rank) || raw.rank < 1 || raw.rank > value.length) throw new Error('invalid-rank');
      row.rank = raw.rank;
    }
    if (raw.score_signals != null) {
      row.score_signals = {} as VideoMoment['score_signals'];
      for (const key of SIGNAL_KEYS) {
        const score = raw.score_signals[key];
        if (!finite(score) || score < 0 || score > 100) throw new Error('invalid-signal-' + key);
        row.score_signals![key] = score;
      }
    }
    if (row.for_you_score != null && !row.why_for_you?.trim()) throw new Error('personal-reason-required');
    if (version >= WATCH_ANALYSIS_VERSION && (row.watch_value == null || !row.why_watch?.trim()
      || row.rank == null || !row.score_signals)) throw new Error('watch-value-analysis-required');
    return row;
  });
  if (version >= WATCH_ANALYSIS_VERSION) {
    if (rows.filter(row => row.watch_value! >= 90).length > Math.max(1, Math.ceil(rows.length / 4))) {
      throw new Error('watch-value-scores-inflated');
    }
    if (new Set(rows.map(row => row.rank)).size !== rows.length) throw new Error('duplicate-moment-rank');
    const ranked = [...rows].sort((a, b) => a.rank! - b.rank!);
    if (ranked.some((row, i) => i > 0 && row.watch_value! > ranked[i - 1].watch_value!)) throw new Error('inconsistent-moment-rank');
  }
  return rows;
}
