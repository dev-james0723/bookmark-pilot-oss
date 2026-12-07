import { describe, expect, it } from 'vitest';
import {
  heatPosition, momentSegments, personalizeMoments, rankMoments, selectHighlights, timestampSeconds,
  totalDuration, watchLabel, type VideoMoment,
} from '../lib/video-moments';
import { SIGNAL_KEYS, validateVideoMoments } from '../supabase/functions/bookmark-pilot-store/video-moments';

const scored = (start: number, end: number, score: number, title = 'Moment ' + start): VideoMoment => ({
  timestamp: String(start), start_seconds: start, end_seconds: end, title,
  watch_value: score, why_watch: 'Shows the evidence.', rank: 1,
  score_signals: Object.fromEntries(SIGNAL_KEYS.map(key => [key, 50])) as VideoMoment['score_signals'],
});

describe('video moment contract', () => {
  it('preserves legacy JSON and optional fields, normalizes nullable times and canonical labels', () => {
    expect(validateVideoMoments([{ timestamp: '01:20', title: 'Legacy', detail: 'Notes' }]))
      .toEqual([{ timestamp: '01:20', title: 'Legacy', detail: 'Notes' }]);
    const row = { ...scored(5, 25, 82), watch_label: 'skim', thumbnail_path: 'cached.jpg' };
    expect(validateVideoMoments([row], 4, 100)[0]).toEqual({ ...row, watch_label: 'high_value' });
    expect(validateVideoMoments([{ ...row, start_seconds: null, end_seconds: null }], 4)[0].start_seconds).toBeUndefined();
  });
  it.each([-1, 101, NaN, Infinity, 82.5, '82'])('rejects invalid new score %s', score => {
    expect(() => validateVideoMoments([{ ...scored(0, 10, 80), watch_value: score }], 4)).toThrow('invalid-watch_value');
  });
  it('rejects malformed ranges, signals, missing evidence, duplicate ranks, and inflated scores', () => {
    expect(() => validateVideoMoments([scored(10, 9, 80)], 4)).toThrow('range');
    expect(() => validateVideoMoments([scored(10, 101, 80)], 4, 100)).toThrow('end_seconds');
    expect(() => validateVideoMoments([{ ...scored(0, 10, 80), score_signals: { novelty: 101 } }], 4)).toThrow('signal');
    expect(() => validateVideoMoments([{ timestamp: '00:00', title: 'Old' }], 4)).toThrow('required');
    expect(() => validateVideoMoments([scored(0, 10, 80), scored(20, 30, 70)], 4)).toThrow('duplicate');
    expect(() => validateVideoMoments([scored(0, 10, 99), { ...scored(20, 30, 98), rank: 2 }], 4)).toThrow('inflated');
  });
  it.each([[0, 'skim'], [54, 'skim'], [55, 'useful'], [74, 'useful'], [75, 'high_value'], [89, 'high_value'], [90, 'must_watch'], [100, 'must_watch']])('labels boundary %s', (score, label) => {
    expect(watchLabel(Number(score))).toBe(label);
  });
});

describe('highlight selection', () => {
  const moments = [scored(0, 120, 65), scored(130, 250, 98), scored(240, 340, 90), scored(360, 500, 85), scored(520, 650, 80)];
  it('prioritizes global value and excludes overlaps with exact budget accounting', () => {
    const segments = momentSegments(moments, 700);
    const five = selectHighlights(segments, 300), ten = selectHighlights(segments, 600);
    expect(five.map(row => row.index)).toEqual([1, 3]);
    expect(totalDuration(five)).toBe(260);
    expect(totalDuration(ten)).toBeLessThanOrEqual(600);
    expect(selectHighlights(segments, 'all').map(row => row.index)).toEqual([0, 1, 3, 4]);
    expect(segments).toHaveLength(5);
  });
  it('excludes redundant adjacent titles but retains distant or distinct insights', () => {
    const rows = [scored(0, 30, 80, 'Demo the new workflow'), scored(30, 60, 95, 'The new workflow demo'), scored(60, 90, 70, 'Unexpected failure')];
    expect(selectHighlights(momentSegments(rows), 'all').map(row => row.index)).toEqual([1, 2]);
  });
  it('uses For You only for ties and sequences selections chronologically', () => {
    const rows = [scored(0, 180, 80), { ...scored(190, 370, 80), for_you_score: 96 }, scored(400, 500, 90)];
    expect(selectHighlights(momentSegments(rows), 300).map(row => row.index)).toEqual([1, 2]);
    expect(rankMoments(momentSegments(rows))[0].index).toBe(2);
  });
  it('uses a conservative fallback, caps by next start/duration and excludes starts beyond duration', () => {
    const legacy = [{ timestamp: '01:00', title: 'One' }, { timestamp: '01:20', title: 'Two' }, { timestamp: '02:00', title: 'Three' }];
    expect(momentSegments(legacy, 95).map(({ start, end }) => [start, end])).toEqual([[60, 80], [80, 95]]);
    expect(momentSegments(legacy)[2].end).toBe(165);
    expect(selectHighlights(momentSegments(legacy), 'all')).toEqual([]);
    expect(timestampSeconds('01:02:03')).toBe(3723);
  });
  it('does not invent duration or overflow heat positions', () => {
    const segment = momentSegments([scored(25, 50, 80)])[0];
    expect(heatPosition(segment, 100)).toEqual({ left: 25, width: 25 });
    expect(heatPosition(segment, null)).toBeNull();
    expect(heatPosition(segment, Infinity)).toBeNull();
    expect(heatPosition(segment, 40)).toEqual({ left: 62.5, width: 37.5 });
  });
});

describe('grounded For You', () => {
  const rows = [scored(0, 20, 95), scored(30, 50, 45)];
  const focus = [{ label: 'Piano', kind: 'topic' as const, weight: 1 }];
  it('omits personal scores without an actual current-focus match', () => {
    expect(personalizeMoments(rows, {}, focus)[0].for_you_score).toBeUndefined();
    expect(personalizeMoments([{ ...rows[0], for_you_score: 99 }], { video_tags: ['Piano'] }, [])[0].for_you_score).toBeUndefined();
  });
  it('uses existing focus weights with video tags and explains inherited context without blending Watch Value', () => {
    const result = personalizeMoments(rows, { video_tags: ['piano'] }, focus);
    expect(result.map(row => row.for_you_score)).toEqual([100, 100]);
    expect(result[0].why_for_you).toContain('Video context matches current focus: Piano');
    expect(result.map(row => row.watch_value)).toEqual([95, 45]);
  });
});
