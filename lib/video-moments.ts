import { relevanceScore, type BookmarkForFilter, type FocusSignal } from './taxonomy';
import { watchLabel, type VideoMoment } from '../supabase/functions/bookmark-pilot-store/video-moments';
export { watchLabel, type VideoMoment };

export type MomentSegment = { index: number; moment: VideoMoment; start: number; end: number };
export type HighlightBudget = 300 | 600 | 'all';
export function timestampSeconds(timestamp: string) {
  if (!/^\d+(?::[0-5]?\d){0,2}(?:\.\d+)?$/.test(timestamp)) return 0;
  return timestamp.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}
export function momentStart(moment: VideoMoment) {
  return Number.isFinite(moment.start_seconds) && moment.start_seconds! >= 0
    ? moment.start_seconds! : timestampSeconds(moment.timestamp);
}
export function momentSegments(moments: VideoMoment[], duration?: number | null): MomentSegment[] {
  const limit = Number.isFinite(duration) && duration! > 0 ? duration! : Infinity;
  const starts = moments.map(momentStart);
  return moments.map((moment, index) => {
    const start = starts[index];
    const next = Math.min(...starts.filter(time => time > start));
    const explicitEnd = Number.isFinite(moment.end_seconds) && moment.end_seconds! > start;
    const end = Math.min(limit, explicitEnd ? moment.end_seconds! : Math.min(next, start + 45));
    return { index, moment, start, end };
  }).filter(segment => segment.start < limit && segment.end > segment.start);
}

export function rankMoments(segments: MomentSegment[]) {
  return [...segments].sort((a, b) => (b.moment.watch_value ?? -1) - (a.moment.watch_value ?? -1)
    || (b.moment.for_you_score ?? -1) - (a.moment.for_you_score ?? -1)
    || (a.moment.rank ?? Infinity) - (b.moment.rank ?? Infinity) || a.start - b.start);
}

function redundant(a: MomentSegment, b: MomentSegment) {
  if (a.start < b.end && b.start < a.end) return true;
  if (Math.min(Math.abs(a.end - b.start), Math.abs(b.end - a.start)) > 15) return false;
  // Unicode tokens also catch adjacent Chinese paraphrases.
  const tokens = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9]+|[\p{Script=Han}]/gu) ?? []);
  const left = tokens(a.moment.title), right = tokens(b.moment.title);
  const intersection = [...left].filter(token => right.has(token)).length;
  return left.size > 0 && intersection / new Set([...left, ...right]).size >= 0.65;
}

/** Greedy by global value; never trim a clip mid-insight just to fill the budget. */
export function selectHighlights(segments: MomentSegment[], budget: HighlightBudget): MomentSegment[] {
  const selected: MomentSegment[] = [];
  let remaining = budget === 'all' ? Infinity : budget;
  for (const segment of rankMoments(segments)) {
    if (segment.moment.watch_value == null || segment.end - segment.start > remaining
      || selected.some(other => redundant(segment, other))) continue;
    selected.push(segment);
    remaining -= segment.end - segment.start;
  }
  return selected.sort((a, b) => a.start - b.start);
}
export function totalDuration(segments: MomentSegment[]) {
  return segments.reduce((total, segment) => total + segment.end - segment.start, 0);
}
export function durationLabel(seconds: number) {
  const rounded = Math.round(seconds);
  return `${Math.floor(rounded / 60)}m ${String(rounded % 60).padStart(2, '0')}s`;
}
export function heatPosition(segment: MomentSegment, duration?: number | null) {
  if (!Number.isFinite(duration) || duration! <= 0 || segment.start >= duration!) return null;
  return { left: segment.start / duration! * 100, width: (Math.min(segment.end, duration!) - segment.start) / duration! * 100 };
}

/** Focus score is independent of Watch Value. Inherited matches are explicitly labeled as video-level context. */
export function personalizeMoments(moments: VideoMoment[], item: BookmarkForFilter & { video_tags?: string[] }, focus: FocusSignal[]): VideoMoment[] {
  const validFocus = focus.filter(signal => signal.label.trim() && Number.isFinite(signal.weight) && signal.weight > 0);
  const context = { ...item, ai_tags: [...(item.ai_tags ?? []), ...(item.video_tags ?? []), item.primary_category ?? ''] };
  const projects = new Set((item.ai_related_projects ?? []).map(label => label.toLowerCase()));
  const topics = new Set([item.primary_tag ?? '', ...context.ai_tags].map(label => label.toLowerCase()));
  const matched = validFocus.filter(signal => (signal.kind === 'project' ? projects : topics).has(signal.label.toLowerCase()));
  return moments.map(moment => {
    // Do not display stale persisted personal scores without current grounded context.
    const base = { ...moment };
    delete base.for_you_score;
    delete base.why_for_you;
    if (!matched.length) return base;
    return { ...base, for_you_score: Math.round(100 * relevanceScore(context, validFocus)),
      why_for_you: 'Video context matches current focus: ' + matched.map(signal => signal.label).join(', ') + '. Applies across this video.' };
  });
}
