export type VideoKeyPoint = { timestamp: string; title: string; detail: string };
export type VideoVisualHighlight = { timestamp: string; observation: string };
export type VideoSpokenHighlight = { timestamp: string; quote_or_summary: string };

export type VideoAnalysisRow = {
  status: string;
  duration_ms: number | null;
  summary_zh_hant: string | null;
  key_points: VideoKeyPoint[] | null;
  visual_highlights: VideoVisualHighlight[] | null;
  spoken_highlights: VideoSpokenHighlight[] | null;
  why_useful: string | null;
  analysis_limitations: string | null;
} | null | undefined;

type StatusPanel = {
  kind: 'pending' | 'processing' | 'failed' | 'unavailable';
  label: string;
};

type CompletePanel = {
  kind: 'complete';
  label: 'VIDEO WATCHED';
  durationLabel: string | null;
  keyPointCount: number;
  summary: string;
  keyPoints: VideoKeyPoint[];
  visualHighlights: VideoVisualHighlight[];
  spokenHighlights: VideoSpokenHighlight[];
  whyUseful: string;
  limitations: string | null;
};

export type VideoPanelViewModel = { kind: 'none' } | StatusPanel | CompletePanel;

const STATUS_LABELS: Record<string, string> = {
  pending: 'Video analysis pending',
  processing: 'Agent is watching this video',
  failed: 'Video analysis failed — retry available',
  unavailable: 'Video unavailable to Watch-it',
};

export function formatVideoDuration(durationMs: number | null | undefined): string | null {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) return null;
  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function getVideoPanelViewModel(video: VideoAnalysisRow): VideoPanelViewModel {
  if (!video) return { kind: 'none' };

  if (video.status === 'complete') {
    const keyPoints = Array.isArray(video.key_points) ? video.key_points : [];
    const limitations = video.analysis_limitations?.trim() ? video.analysis_limitations : null;
    return {
      kind: 'complete',
      label: 'VIDEO WATCHED',
      durationLabel: formatVideoDuration(video.duration_ms),
      keyPointCount: keyPoints.length,
      summary: video.summary_zh_hant ?? '',
      keyPoints: keyPoints.slice(0, 4),
      visualHighlights: Array.isArray(video.visual_highlights) ? video.visual_highlights : [],
      spokenHighlights: Array.isArray(video.spoken_highlights) ? video.spoken_highlights : [],
      whyUseful: video.why_useful ?? '',
      limitations,
    };
  }

  const label = STATUS_LABELS[video.status];
  if (!label) return { kind: 'none' };
  return { kind: video.status as StatusPanel['kind'], label };
}

type Props = { video: VideoAnalysisRow };

export function VideoAnalysisPanel({ video }: Props) {
  const model = getVideoPanelViewModel(video);
  if (model.kind === 'none') return null;

  if (model.kind !== 'complete') {
    return (
      <div className={`video-panel video-panel-${model.kind}`}>
        <div className="video-panel-kicker">
          <span>VIDEO ANALYSIS</span>
        </div>
        <p className="video-panel-status">{model.label}</p>
      </div>
    );
  }

  const metaParts = [
    model.durationLabel,
    `${model.keyPointCount} key moment${model.keyPointCount === 1 ? '' : 's'}`,
  ].filter(Boolean);

  return (
    <div className="video-panel video-panel-complete">
      <div className="video-panel-kicker">
        <span>{model.label}</span>
        <span>{metaParts.join(' · ')}</span>
      </div>

      {model.summary && <p className="video-panel-summary">{model.summary}</p>}

      {model.keyPoints.length > 0 && (
        <ol className="video-panel-key-points">
          {model.keyPoints.map((point, index) => (
            <li key={`${point.timestamp}-${index}`}>
              <span className="video-panel-timestamp">{point.timestamp}</span>
              <strong>{point.title}</strong>
              <p>{point.detail}</p>
            </li>
          ))}
        </ol>
      )}

      {model.visualHighlights.length > 0 && (
        <details className="video-panel-details">
          <summary>What was shown</summary>
          <ul>
            {model.visualHighlights.map((item, index) => (
              <li key={`${item.timestamp}-${index}`}>
                <span className="video-panel-timestamp">{item.timestamp}</span> {item.observation}
              </li>
            ))}
          </ul>
        </details>
      )}

      {model.spokenHighlights.length > 0 && (
        <details className="video-panel-details">
          <summary>What was said</summary>
          <ul>
            {model.spokenHighlights.map((item, index) => (
              <li key={`${item.timestamp}-${index}`}>
                <span className="video-panel-timestamp">{item.timestamp}</span> {item.quote_or_summary}
              </li>
            ))}
          </ul>
        </details>
      )}

      {model.whyUseful && (
        <div className="video-panel-why">
          <b>Why useful</b>
          <p>{model.whyUseful}</p>
        </div>
      )}

      {model.limitations && (
        <div className="video-panel-limitations">
          <b>Limitations</b>
          <p>{model.limitations}</p>
        </div>
      )}
    </div>
  );
}
