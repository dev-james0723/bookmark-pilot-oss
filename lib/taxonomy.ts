export const PARENT_CATEGORIES = [
  'Technology',
  'Design',
  'Automation & Systems',
  'Media & Content',
  'Business & Product',
  'Research & Knowledge',
  'Music & Teaching',
  'Personal / Reference',
] as const;

export type ParentCategory = typeof PARENT_CATEGORIES[number];
export type SmartView =
  | 'all'
  | 'inbox'
  | 'for-you'
  | 'hot-now'
  | 'try-next'
  | 'needs-review';

export type FocusSignal = {
  label: string;
  kind: 'project' | 'topic';
  weight: number;
};

export type BookmarkForFilter = {
  primary_category?: string | null;
  primary_tag?: string | null;
  content_type?: string | null;
  suggested_action?: string | null;
  taxonomy_confidence?: number | null;
  ai_related_projects?: string[] | null;
  ai_tags?: string[] | null;
  reading_state?: string | null;
  analysis_status?: string | null;
};

const META: Record<ParentCategory, { tone: string; label: string }> = {
  Technology: { tone: 'blue', label: 'Technology' },
  Design: { tone: 'violet', label: 'Design' },
  'Automation & Systems': { tone: 'orange', label: 'Automation' },
  'Media & Content': { tone: 'coral', label: 'Media' },
  'Business & Product': { tone: 'green', label: 'Business' },
  'Research & Knowledge': { tone: 'teal', label: 'Research' },
  'Music & Teaching': { tone: 'gold', label: 'Music' },
  'Personal / Reference': { tone: 'slate', label: 'Reference' },
};

export function categoryMeta(value?: string | null) {
  return META[(PARENT_CATEGORIES as readonly string[]).includes(value ?? '')
    ? value as ParentCategory
    : 'Personal / Reference'];
}

export function relevanceScore(item: BookmarkForFilter, focus: FocusSignal[]) {
  if (!focus.length) return 0;
  const projectSet = new Set((item.ai_related_projects ?? []).map(v => v.toLowerCase()));
  const topicSet = new Set([
    item.primary_tag ?? '',
    ...(item.ai_tags ?? []),
  ].map(v => v.toLowerCase()).filter(Boolean));

  let score = 0;
  let available = 0;
  for (const signal of focus) {
    available += signal.weight;
    const hit = signal.kind === 'project'
      ? projectSet.has(signal.label.toLowerCase())
      : topicSet.has(signal.label.toLowerCase());
    if (hit) score += signal.weight;
  }
  return available ? Math.min(1, score / Math.max(1, available * 0.55)) : 0;
}

export function smartViewMatch(
  item: BookmarkForFilter,
  view: SmartView,
  focus: FocusSignal[],
) {
  if (view === 'all') return true;
  if (view === 'inbox') {
    return (item.reading_state ?? 'unread') === 'unread';
  }
  if (view === 'for-you') {
    return relevanceScore(item, focus) >= 0.45;
  }
  if (view === 'hot-now') {
    return relevanceScore(item, focus) >= 0.7;
  }
  if (view === 'try-next') {
    return ['Try', 'Implement'].includes(item.suggested_action ?? '');
  }
  return item.analysis_status !== 'complete'
    || (item.taxonomy_confidence ?? 0) < 0.55;
}

export type FallbackTaxonomyInput = {
  text?: string | null;
  title?: string | null;
  tags?: string[] | null;
  sourceUrl?: string | null;
};

export type FallbackTaxonomy = {
  primary_category: ParentCategory;
  primary_tag: string;
  category_path: string[];
  content_type: string;
  suggested_action: string;
  taxonomy_confidence: number;
};

export function fallbackTaxonomy(input: FallbackTaxonomyInput): FallbackTaxonomy {
  const haystack = [
    input.title ?? '',
    input.text ?? '',
    ...(input.tags ?? []),
    input.sourceUrl ?? '',
  ].join(' ').toLowerCase();

  const choose = (
    category: ParentCategory,
    tag: string,
    child: string,
    confidence = 0.68,
  ) => ({ category, tag, child, confidence });

  let result = choose('Personal / Reference', 'General Reference', 'Reference', 0.5);
  if (/piano|music|score|harmony|pedagogy|theory|chopin|godowsky/.test(haystack)) {
    result = choose('Music & Teaching', /pedagog|theory|teaching/.test(haystack) ? 'Music Pedagogy' : 'Music Research', 'Music');
  } else if (/gsap|animation|motion|flip|frontend|ui|ux|design|template/.test(haystack)) {
    result = choose('Design', /gsap|animation|motion|flip/.test(haystack) ? 'Frontend Motion' : 'Product Design', 'Digital Design', 0.74);
  } else if (/agent|automation|workflow|context|memory|token|prompt/.test(haystack)) {
    result = choose('Automation & Systems', /agent/.test(haystack) ? 'AI Agents' : 'Automation Workflows', 'AI Systems', 0.72);
  } else if (/video|ffmpeg|subtitle|storyboard|social media|caption|publishing/.test(haystack)) {
    result = choose('Media & Content', /video|ffmpeg|subtitle|storyboard/.test(haystack) ? 'Video Workflow' : 'Social Content', 'Content Systems');
  } else if (/paper|research|study|academic|arxiv|journal/.test(haystack)) {
    result = choose('Research & Knowledge', 'Research Methods', 'Research');
  } else if (/saas|startup|growth|business|monetiz|marketing|product strategy/.test(haystack)) {
    result = choose('Business & Product', 'Product Strategy', 'Product');
  } else if (/api|github|typescript|next\.?js|code|database|supabase|developer|llm|model|ai tool/.test(haystack)) {
    result = choose('Technology', /llm|model|ai tool/.test(haystack) ? 'AI Tools' : 'Developer Tooling', 'Software');
  }

  let contentType = 'Reference';
  if (/github\.com|\brepo\b|repository/.test(haystack)) contentType = 'Repo';
  else if (/tutorial|guide|how to|step.by.step/.test(haystack)) contentType = 'Tutorial';
  else if (/paper|research|arxiv|journal/.test(haystack)) contentType = 'Research';
  else if (/template/.test(haystack)) contentType = 'Template';
  else if (/tool|app|plugin|extension|library/.test(haystack)) contentType = 'Tool';
  else if (/article|blog|essay/.test(haystack)) contentType = 'Article';

  const suggested = ['Tool', 'Tutorial', 'Repo', 'Template'].includes(contentType)
    ? 'Try'
    : contentType === 'Research'
      ? 'Review'
      : 'Reference';

  return {
    primary_category: result.category,
    primary_tag: result.tag,
    category_path: [result.category, result.child, result.tag],
    content_type: contentType,
    suggested_action: suggested,
    taxonomy_confidence: result.confidence,
  };
}
