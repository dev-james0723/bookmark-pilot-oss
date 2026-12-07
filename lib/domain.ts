import { createHash } from 'node:crypto';
import { z } from 'zod';
import { safeUrl } from './security';
import { videoContentHash } from './video-analysis';

const urlSchema = z.object({
  expanded_url: z.string().optional(),
  unwound_url: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
});
const entities = z.object({ urls: z.array(urlSchema).optional() });
const note = z.object({ text: z.string(), entities: entities.optional() });
const postSchema = z.object({
  id: z.string().regex(/^\d{1,25}$/),
  text: z.string().default(''),
  created_at: z.string().optional(),
  author_id: z.string().optional(),
  username: z.string().optional(),
  note_tweet: note.optional(),
  note_post: note.optional(),
  entities: entities.optional(),
  attachments: z.object({ media_keys: z.array(z.string()).optional() }).optional(),
});

const pageSchema = z.object({
  data: z.array(postSchema).max(100).optional(),
  meta: z.object({
    next_token: z.string().optional(),
    result_count: z.number().optional(),
  }).optional(),
  errors: z.array(z.unknown()).optional(),
  includes: z.object({
    users: z.array(z.object({
      id: z.string(),
      username: z.string(),
      name: z.string().optional(),
    })).optional(),
    media: z.array(z.object({
      media_key: z.string(),
      url: z.string().optional(),
      preview_image_url: z.string().optional(),
      type: z.string(),
      width: z.number().optional(),
      height: z.number().optional(),
      duration_ms: z.number().optional(),
      variants: z.array(z.object({
        bit_rate: z.number().optional(),
        content_type: z.string().optional(),
        url: z.string(),
      })).optional(),
    })).optional(),
  }).optional(),
}).refine(
  value => value.data !== undefined ||
    value.meta !== undefined ||
    !!value.errors?.length,
  'Malformed bookmark response',
);

export function classify(text: string): string[] {
  const rules: Record<string, RegExp> = {
    ai: /\b(agent|llm|context|memory|prompt|tokens?|ai)\b/i,
    design: /\b(gsap|flip|design|animation|typography|ux|ui)\b/i,
    development: /\b(next\.?js|typescript|api|oauth|github|code|database)\b/i,
    video: /\b(ffmpeg|video|subtitle|storyboard|elevenlabs|film)\b/i,
    social: /\b(caption|publishing|social media|brand voice|campaign)\b/i,
    music: /\b(piano|music|sonata|harmony|chopin|godowsky)\b/i,
  };
  const found = Object.entries(rules)
    .filter(([, rule]) => rule.test(text))
    .map(([name]) => name);
  return found.length ? found : ['personal'];
}

export function normalizePage(input: unknown, now: string) {
  const page = pageSchema.parse(input);
  const seen = new Set<string>();
  const items = (page.data ?? [])
    .filter(post => {
      if (seen.has(post.id)) return false;
      seen.add(post.id);
      return true;
    })
    .map(post => {
      const long = post.note_post ?? post.note_tweet;
      const text = (long?.text ?? post.text).slice(0, 100000);
      const author = page.includes?.users
        ?.find(user => user.id === post.author_id)?.username ??
        post.username ??
        '';
      const links = (long?.entities?.urls ?? post.entities?.urls ?? [])
        .flatMap(link => {
          const url = safeUrl(link.unwound_url ?? link.expanded_url);
          return url ? [{
            url,
            title: link.title ?? new URL(url).hostname,
            description: link.description ?? '',
          }] : [];
        })
        .filter((link, index, all) =>
          all.findIndex(other => other.url === link.url) === index);
      const mediaKeys = new Set(post.attachments?.media_keys ?? []);
      const media = (page.includes?.media ?? [])
        .filter(item => mediaKeys.has(item.media_key))
        .map(item => ({
          media_key: item.media_key,
          type: item.type,
          url: item.url ?? null,
          preview_image_url: item.preview_image_url ?? null,
          width: item.width ?? null,
          height: item.height ?? null,
          duration_ms: item.duration_ms ?? null,
          variants: (item.variants ?? []).map(variant => ({
            bit_rate: variant.bit_rate ?? null,
            content_type: variant.content_type ?? null,
            url: variant.url,
          })),
        }));
      const hasVideo = media.some(item =>
        item.type === 'video' || item.type === 'animated_gif');
      const source = {
        source_url: `https://x.com/i/status/${post.id}`,
        author,
        title: links[0]?.title ?? (text.slice(0, 100) || 'Saved post'),
        text,
        links,
      };
      const videoMedia = post.attachments?.media_keys
        ?.map(key => page.includes?.media?.find(item => item.media_key === key))
        .find(item => item?.type === 'video');
      const videoDescriptor = videoMedia
        ? {
            media_key: videoMedia.media_key,
            media_type: 'video' as const,
            duration_ms: videoMedia.duration_ms ?? null,
            preview_url: safeUrl(videoMedia.preview_image_url) ?? null,
          }
        : null;
      const video = videoDescriptor
        ? { ...videoDescriptor, video_content_hash: videoContentHash(videoDescriptor) }
        : null;
      return {
        id: post.id,
        ...source,
        media,
        has_video: hasVideo,
        video_analysis_status: hasVideo ? 'pending' : 'not_video',
        topics: classify(text),
        projects: [],
        reading_state: 'unread',
        notes: '',
        manual_classification: false,
        first_seen_at: now,
        published_at: post.created_at && !Number.isNaN(Date.parse(post.created_at))
          ? post.created_at
          : null,
        observed_at: now,
        coverage: 'post-only',
        analysis_status: 'pending',
        content_hash: createHash('sha256')
          .update(JSON.stringify(source))
          .digest('hex'),
        video,
      };
    });
  return {
    items,
    next: page.meta?.next_token ?? null,
    coverage: page.meta?.next_token || page.errors?.length
      ? 'partial'
      : 'complete',
  };
}

export function mergeSource<
  T extends Record<string, unknown>
>(
  old: T,
  fresh: Record<string, unknown>,
): T & Record<string, unknown> {
  return {
    ...old,
    ...fresh,
    first_seen_at: old.first_seen_at,
    reading_state: old.reading_state,
    notes: old.notes,
    projects: old.projects,
    manual_classification: old.manual_classification,
    topics: old.manual_classification ? old.topics : fresh.topics,
  };
}
