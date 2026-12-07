import { z } from 'zod';
import { PARENT_CATEGORIES } from './taxonomy';

export const ACTIVE_PROJECTS = [
  'D Festival',
  'Raffi',
  'Token Pilot',
  'PonderBean',
  'Bookmark Pilot',
  'My Best Life OS',
  'Music & teaching',
] as const;

const analysisSchema = z.object({
  title: z.string().min(1).max(140),
  summary_zh_hant: z.string().min(1).max(1200),
  tags: z.array(z.string().min(1).max(60)).max(10),
  related_projects: z.array(z.string().min(1).max(80)).max(8),
  why_useful: z.string().min(1).max(800),
  confidence: z.number().min(0).max(1),
  primary_category: z.enum(PARENT_CATEGORIES),
  primary_tag: z.string().min(1).max(60),
  category_path: z.array(z.string().min(1).max(60)).min(2).max(4),
  content_type: z.enum([
    'Tool', 'Tutorial', 'Repo', 'Research', 'Article', 'Template',
    'Inspiration', 'Product', 'Opinion', 'News', 'Prompt', 'Reference',
  ]),
  suggested_action: z.enum(['Inbox', 'Review', 'Try', 'Implement', 'Reference', 'Archive']),
  taxonomy_confidence: z.number().min(0).max(1),
});

export type BookmarkAnalysis = z.infer<typeof analysisSchema>;

export type AnalysisSource = {
  text: string;
  author?: string;
  source_url: string;
  raw_links?: Array<{ url?: string; title?: string; description?: string }>;
};

export function parseAnalysisJson(raw: string): BookmarkAnalysis {
  const parsed = analysisSchema.parse(JSON.parse(raw));
  const tags = [...new Set(parsed.tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0))];
  const allowed = new Set<string>(ACTIVE_PROJECTS);
  const related_projects = [...new Set(parsed.related_projects.filter((name) => allowed.has(name)))];
  return { ...parsed, tags, related_projects };
}

export function buildAnalysisPrompt(source: AnalysisSource): string {
  const links = (source.raw_links ?? []).map((link, index) => ({
    index: index + 1,
    url: link.url ?? '',
    title: link.title ?? '',
    description: link.description ?? '',
    evidence: 'metadata only',
  }));

  return [
    'Analyze this saved X post for a private research library.',
    'Write the summary in Traditional Chinese.',
    'Use only the X post text and provided link metadata.',
    'Linked-page fields are metadata only. If the linked body is not supplied, do not claim to have read, summarized, verified, or watched it.',
    'Separate source facts from inference. Be concise and practical.',
    'Choose related_projects only from: ' + ACTIVE_PROJECTS.join(', ') + '.',
    'Choose exactly one primary_category from: ' + PARENT_CATEGORIES.join(', ') + '.',
    'Choose one concise primary_tag that describes what the post is actually about, not which project it belongs to.',
    'category_path must begin with primary_category and end with primary_tag.',
    'Choose content_type from Tool, Tutorial, Repo, Research, Article, Template, Inspiration, Product, Opinion, News, Prompt, Reference.',
    'Choose suggested_action from Inbox, Review, Try, Implement, Reference, Archive.',
    'taxonomy_confidence reflects confidence in the content classification only.',
    'Return the full structured research note and taxonomy.',
    '',
    'SOURCE:',
    JSON.stringify({
      author: source.author ?? '',
      source_url: source.source_url,
      post_text: source.text,
      linked_material: links,
    }),
  ].join('\n');
}

export function extractResponseText(payload: unknown): string {
  const direct = (payload as { output_text?: unknown })?.output_text;
  if (typeof direct === 'string' && direct.trim()) return direct;

  const output = (payload as { output?: unknown })?.output;
  if (!Array.isArray(output)) throw new Error('OPENAI_RESPONSE_TEXT_MISSING');

  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      if ((part as { type?: unknown }).type !== 'output_text') continue;
      const value = (part as { text?: unknown }).text;
      if (typeof value === 'string' && value.trim()) return value;
    }
  }
  throw new Error('OPENAI_RESPONSE_TEXT_MISSING');
}

export const analysisJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    summary_zh_hant: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' } },
    related_projects: { type: 'array', items: { type: 'string' } },
    why_useful: { type: 'string' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    primary_category: { type: 'string', enum: [...PARENT_CATEGORIES] },
    primary_tag: { type: 'string' },
    category_path: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 },
    content_type: {
      type: 'string',
      enum: ['Tool', 'Tutorial', 'Repo', 'Research', 'Article', 'Template', 'Inspiration', 'Product', 'Opinion', 'News', 'Prompt', 'Reference'],
    },
    suggested_action: {
      type: 'string',
      enum: ['Inbox', 'Review', 'Try', 'Implement', 'Reference', 'Archive'],
    },
    taxonomy_confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: [
    'title',
    'summary_zh_hant',
    'tags',
    'related_projects',
    'why_useful',
    'confidence',
    'primary_category',
    'primary_tag',
    'category_path',
    'content_type',
    'suggested_action',
    'taxonomy_confidence',
  ],
} as const;

export async function analyzeBookmarkWithOpenAI(
  source: AnalysisSource,
): Promise<BookmarkAnalysis> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY_REQUIRED');
  const model = process.env.OPENAI_SUMMARY_MODEL || 'gpt-5.6-luna';

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      input: [
        {
          role: 'system',
          content: 'You are a precise research librarian. Follow the requested JSON schema and never invent source access.',
        },
        {
          role: 'user',
          content: buildAnalysisPrompt(source),
        },
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'bookmark_analysis',
          strict: true,
          schema: analysisJsonSchema,
        },
      },
    }),
    cache: 'no-store',
  });

  const payload = await response.json();
  if (!response.ok) {
    const code = typeof payload?.error?.code === 'string'
      ? payload.error.code
      : String(response.status);
    throw new Error('OPENAI_ANALYSIS_FAILED_' + code);
  }

  return parseAnalysisJson(extractResponseText(payload));
}
