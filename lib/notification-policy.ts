export function inQuietHours(
  start: string,
  end: string,
  current: string,
) {
  const toMinutes = (value: string) => {
    const [h, m] = value.split(':').map(Number);
    return h * 60 + m;
  };
  const s = toMinutes(start);
  const e = toMinutes(end);
  const c = toMinutes(current);
  if (s === e) return false;
  return s < e ? c >= s && c < e : c >= s || c < e;
}

export function shouldCreateSmartAlert(
  relevance: number,
  highRelevanceOnly: boolean,
) {
  return highRelevanceOnly ? relevance >= .72 : relevance >= .45;
}

export function detroitClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Detroit',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) =>
    parts.find(part => part.type === type)?.value ?? '';
  return {
    date: get('year') + '-' + get('month') + '-' + get('day'),
    time: get('hour') + ':' + get('minute'),
    weekday: new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Detroit',
      weekday: 'short',
    }).format(now),
  };
}

export function localDetroitDate(now = new Date()) {
  return detroitClock(now).date;
}
