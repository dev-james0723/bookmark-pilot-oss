const DURATION_RE = /\*\*Duration:\*\*.*\(([\d.]+)s\)/;
const FRAME_LINE_RE = /^-\s*`([^`]+\.jpg)`/;
const SOURCE_LINE_RE = /^_Source:\s*(.+?)\.?_$/;
const FENCE_RE = /```\r?\n([\s\S]*?)```/;
const BLOCKQUOTE_RE = /^>\s*(.+)$/;

function extractSection(report, heading) {
  const lines = report.split(/\r?\n/);
  const startIndex = lines.findIndex((line) => line.trim() === heading);
  if (startIndex === -1) return null;
  const rest = lines.slice(startIndex + 1);
  const endIndex = rest.findIndex((line) => line.startsWith('## '));
  const sectionLines = endIndex === -1 ? rest : rest.slice(0, endIndex);
  return sectionLines.join('\n');
}

function parseFramePaths(report) {
  const section = extractSection(report, '## Frames');
  if (!section) return [];
  return section
    .split(/\r?\n/)
    .map((line) => line.match(FRAME_LINE_RE))
    .filter((match) => match !== null)
    .map((match) => match[1]);
}

function parseTranscript(report) {
  const section = extractSection(report, '## Transcript');
  if (!section) {
    return { transcriptSource: 'none', transcriptText: '' };
  }

  let transcriptSource = 'none';
  for (const line of section.split(/\r?\n/)) {
    const match = line.match(SOURCE_LINE_RE);
    if (match) {
      const label = match[1].trim().toLowerCase();
      if (label.startsWith('whisper')) {
        transcriptSource = 'whisper';
      } else if (label === 'captions') {
        transcriptSource = 'native_captions';
      }
      break;
    }
  }

  const fenceMatch = section.match(FENCE_RE);
  const transcriptText = fenceMatch ? fenceMatch[1].replace(/\r?\n$/, '') : '';

  return { transcriptSource, transcriptText };
}

function parseDuration(report) {
  const match = report.match(DURATION_RE);
  return match ? Number(match[1]) : null;
}

function parseLimitations(report) {
  return report
    .split(/\r?\n/)
    .map((line) => line.match(BLOCKQUOTE_RE))
    .filter((match) => match !== null)
    .map((match) => match[1].trim());
}

export function parseWatchReport(report) {
  const framePaths = parseFramePaths(report);
  const { transcriptSource, transcriptText } = parseTranscript(report);
  const durationSeconds = parseDuration(report);
  const limitations = parseLimitations(report);

  return {
    framePaths,
    transcriptSource,
    transcriptText,
    durationSeconds,
    limitations,
  };
}
