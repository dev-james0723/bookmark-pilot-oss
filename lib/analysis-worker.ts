import { analyzeBookmarkWithOpenAI, type BookmarkAnalysis } from './ai-analysis';
import { fallbackTaxonomy } from './taxonomy';
import {
  listPendingAnalysis,
  markBookmarkAnalysisFailed,
  saveBookmarkAnalysis,
  saveBookmarkTaxonomy,
  type PendingAnalysisBookmark,
} from './store';

type BatchDeps = {
  model: string;
  analyze: (item: PendingAnalysisBookmark) => Promise<BookmarkAnalysis>;
  save: (id: string, analysis: BookmarkAnalysis, model: string) => Promise<void>;
  fail: (id: string, error: string) => Promise<void>;
};

export async function processAnalysisBatch(
  items: PendingAnalysisBookmark[],
  deps: BatchDeps,
) {
  let completed = 0;
  let failed = 0;

  for (const item of items) {
    try {
      const analysis = await deps.analyze(item);
      await deps.save(item.id, analysis, deps.model);
      completed += 1;
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : 'analysis-failed';
      await deps.fail(item.id, message);
    }
  }

  return { attempted: items.length, completed, failed };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  async function runWorker() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

type AnalysisOutcome = 'completed' | 'taxonomyFallback' | 'failed';

async function analyzeOneBookmark(
  item: PendingAnalysisBookmark,
  model: string,
): Promise<AnalysisOutcome> {
  try {
    const analysis = await analyzeBookmarkWithOpenAI({
      text: item.text,
      author: item.author,
      source_url: item.source_url,
      raw_links: item.raw_links,
    });
    await saveBookmarkAnalysis(item.id, analysis, model, 2);
    return 'completed';
  } catch (error) {
    const message = error instanceof Error ? error.message : 'analysis-failed';
    try {
      const taxonomy = fallbackTaxonomy({
        text: item.text,
        title: item.title,
        tags: item.ai_tags,
        sourceUrl: item.source_url,
      });
      await saveBookmarkTaxonomy(
        item.id,
        taxonomy,
        !!item.ai_summary,
        message,
      );
      return 'taxonomyFallback';
    } catch (fallbackError) {
      const fallbackMessage = fallbackError instanceof Error
        ? fallbackError.message
        : message;
      await markBookmarkAnalysisFailed(item.id, fallbackMessage);
      return 'failed';
    }
  }
}

export async function analyzePendingBookmarks(limit = 10, concurrency = 4) {
  if (process.env.OPENAI_ANALYSIS_ENABLED !== 'true') {
    return {
      attempted: 0,
      completed: 0,
      taxonomyFallback: 0,
      failed: 0,
      skipped: 'cloud-analysis-disabled',
    };
  }

  const items = await listPendingAnalysis(limit);
  const model = process.env.OPENAI_SUMMARY_MODEL || 'gpt-5.6-luna';
  const outcomes = await mapWithConcurrency(
    items,
    Math.max(1, Math.min(8, concurrency)),
    item => analyzeOneBookmark(item, model),
  );

  return {
    attempted: items.length,
    completed: outcomes.filter(outcome => outcome === 'completed').length,
    taxonomyFallback: outcomes.filter(outcome => outcome === 'taxonomyFallback').length,
    failed: outcomes.filter(outcome => outcome === 'failed').length,
  };
}

export type DrainAnalysisOptions = {
  batchSize?: number;
  concurrency?: number;
  maxItems?: number;
  maxDurationMs?: number;
};

export async function drainPendingBookmarkAnalysis(
  options: DrainAnalysisOptions = {},
) {
  if (process.env.OPENAI_ANALYSIS_ENABLED !== 'true') {
    return {
      attempted: 0,
      completed: 0,
      taxonomyFallback: 0,
      failed: 0,
      passes: 0,
      remaining: false,
      skipped: 'cloud-analysis-disabled',
    };
  }

  const batchSize = Math.max(1, Math.min(50, options.batchSize ?? 20));
  const concurrency = Math.max(1, Math.min(8, options.concurrency ?? 4));
  const maxItems = Math.max(batchSize, Math.min(1000, options.maxItems ?? 500));
  const maxDurationMs = Math.max(30_000, Math.min(240_000, options.maxDurationMs ?? 210_000));
  const deadline = Date.now() + maxDurationMs;

  let attempted = 0;
  let completed = 0;
  let taxonomyFallback = 0;
  let failed = 0;
  let passes = 0;

  while (attempted < maxItems && Date.now() < deadline - 30_000) {
    const limit = Math.min(batchSize, maxItems - attempted);
    const result = await analyzePendingBookmarks(limit, concurrency);
    if ('skipped' in result) break;

    attempted += result.attempted;
    completed += result.completed;
    taxonomyFallback += result.taxonomyFallback;
    failed += result.failed;
    passes += 1;

    if (result.attempted === 0 || result.attempted < limit) break;
  }

  const remaining = (await listPendingAnalysis(1)).length > 0;
  return {
    attempted,
    completed,
    taxonomyFallback,
    failed,
    passes,
    remaining,
  };
}
