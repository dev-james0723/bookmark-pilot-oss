'use client';

import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import type { BookmarkForFilter, FocusSignal } from '../../../lib/taxonomy';
import {
  durationLabel, heatPosition, momentSegments, personalizeMoments, selectHighlights,
  totalDuration, watchLabel, type HighlightBudget, type MomentSegment, type VideoMoment,
} from '../../../lib/video-moments';

type HighlightItem = BookmarkForFilter & {
  id: string; video_key_moments?: VideoMoment[]; video_tags?: string[]; video_duration_seconds?: number | null;
};

export function useVideoHighlights(item: HighlightItem | null, focus: FocusSignal[], player: RefObject<HTMLVideoElement | null>) {
  const [budget, setBudget] = useState<HighlightBudget>(300);
  const [actualDuration, setActualDuration] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [running, setRunning] = useState(false);
  const sequence = useRef<{ segments: MomentSegment[]; cursor: number } | null>(null);
  useEffect(() => {
    sequence.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset playback only when the bookmark changes
    setActualDuration(null);
    setRunning(false);
    setActiveIndex(-1);
  }, [item?.id]);
  const duration = actualDuration ?? item?.video_duration_seconds;
  const moments = personalizeMoments(item?.video_key_moments ?? [], item ?? {}, focus);
  const segments = momentSegments(moments, duration);
  const selected = selectHighlights(segments, budget);
  function stop() {
    sequence.current = null;
    setRunning(false);
  }
  function start(seek: (segment: MomentSegment) => void) {
    if (!selected.length || !player.current) return;
    sequence.current = { segments: selected, cursor: 0 };
    setRunning(true);
    setActiveIndex(selected[0].index);
    seek(selected[0]);
  }
  function onTimeUpdate(advance: (segment: MomentSegment) => void, ended = false) {
    const video = player.current;
    if (!video) return;
    setActiveIndex(segments.find(segment => video.currentTime >= segment.start && video.currentTime < segment.end)?.index ?? -1);
    const playlist = sequence.current;
    if (!playlist || video.seeking || (!ended && video.paused)) return;
    const segment = playlist.segments[playlist.cursor];
    if (!ended && video.currentTime < segment.end) return;
    const next = playlist.segments[++playlist.cursor];
    if (!next) {
      video.pause();
      stop();
      return;
    }
    setActiveIndex(next.index);
    advance(next);
  }
  function onMetadata() {
    const value = player.current?.duration;
    if (Number.isFinite(value) && value! > 0) setActualDuration(value!);
  }
  function onSeeking() {
    const video = player.current;
    const playlist = sequence.current;
    if (!video || !playlist) return;
    const current = playlist.segments[playlist.cursor];
    // A native-controls scrub outside this clip returns the player to ordinary playback.
    if (video.currentTime < current.start - 0.1 || video.currentTime >= current.end) stop();
  }
  return { budget, setBudget: (value: HighlightBudget) => { stop(); setBudget(value); }, duration,
    moments, segments, selected, activeIndex, running, start, stop, onTimeUpdate, onMetadata, onSeeking };
}
export type VideoHighlights = ReturnType<typeof useVideoHighlights>;

export function HighlightControls({ highlights, canPlay, onStart }: {
  highlights: VideoHighlights; canPlay: boolean; onStart: () => void;
}) {
  if (!highlights.moments.some(moment => moment.watch_value != null)) return null;
  return <div className="video-highlight-controls">
    <div><strong>精選 {highlights.selected.length} 個片段 · 共 {durationLabel(totalDuration(highlights.selected))}</strong>
      {!highlights.selected.length && <small>這個時間預算放不下完整的已評分片段。可以選擇全部。</small>}</div>
    <div className="video-highlight-actions">
      <label>精華時間 <select aria-label="Highlight time budget" value={highlights.budget}
        onChange={event => highlights.setBudget(event.target.value === 'all' ? 'all' : Number(event.target.value) as HighlightBudget)}>
        <option value={300}>5 分鐘</option><option value={600}>10 分鐘</option><option value="all">全部</option>
      </select></label>
      <button type="button" disabled={!canPlay || !highlights.selected.length} onClick={highlights.running ? highlights.stop : onStart}>
        {highlights.running ? '退出精華模式' : '播放精華片段'}
      </button>
    </div>
    {highlights.running && <small role="status">正在播放精華片段，會自動跳至下一段</small>}
  </div>;
}

export function TimelineHeatmap({ highlights, onJump }: { highlights: VideoHighlights; onJump: (index: number) => void }) {
  if (!highlights.duration || !Number.isFinite(highlights.duration)) return null;
  const scored = highlights.segments.filter(segment => segment.moment.watch_value != null);
  if (!scored.length) return null;
  return <div className="video-heatmap" role="group" aria-label="Watch Value timeline">
    {scored.map(segment => {
      const position = heatPosition(segment, highlights.duration);
      if (!position) return null;
      const top = highlights.selected.some(selected => selected.index === segment.index);
      return <button key={segment.index} type="button"
        className={'video-heat-segment' + (top ? ' is-selected' : '') + (highlights.activeIndex === segment.index ? ' is-active' : '')}
        style={{ left: position.left + '%', width: position.width + '%', '--heat': 0.25 + segment.moment.watch_value! / 100 * 0.75 } as React.CSSProperties}
        aria-label={`${segment.moment.timestamp} ${segment.moment.title} · Watch ${segment.moment.watch_value}${top ? ' · selected highlight' : ''}`}
        title={`${segment.moment.title} · Watch ${segment.moment.watch_value}`}
        onClick={() => onJump(segment.index)} />;
    })}
  </div>;
}

export function WatchScoreBadge({ moment }: { moment: VideoMoment }) {
  const id = useId();
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  if (moment.watch_value == null) return null;
  const open = pinned || hovered || focused;
  return <div className="watch-score-anchor" onPointerDown={event => event.stopPropagation()}
    onPointerUp={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
    <button type="button" className="watch-score-badge" aria-label={`Why Watch ${moment.watch_value}: ${moment.title}`}
      aria-expanded={open} aria-controls={id} aria-describedby={open ? id : undefined}
      onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); setPinned(false); }}
      onClick={() => { setPinned(value => !value); setFocused(false); setHovered(false); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setPinned(false); setHovered(false); setFocused(false); } }}>
      Watch {moment.watch_value}
    </button>
    {open && <div id={id} role="tooltip" className="watch-score-reason">
      <strong>{watchLabel(moment.watch_value).replaceAll('_', ' ').toUpperCase()}</strong>
      <p>{moment.why_watch || '與這段影片其他片段相比的觀看價值。'}</p>
      {moment.for_you_score != null && <><strong>For You {moment.for_you_score}</strong><p>{moment.why_for_you}</p></>}
    </div>}
  </div>;
}
