import { drainPendingBookmarkAnalysis } from './analysis-worker';
import { runProactiveLibrary } from './proactive';
import { loadOwnerXMonitoringPolicy,runMultiXSync } from './x-multi';

export type DailyBookmarkPipelineOptions = {
  syncMaxPages?: number;
  analysisMaxItems?: number;
  analysisBatchSize?: number;
  analysisConcurrency?: number;
  analysisMaxDurationMs?: number;
};

export async function runDailyBookmarkPipeline(
  now = new Date(),
  options: DailyBookmarkPipelineOptions = {},
) {
  // The old singleton poller is retired for unattended daily runs.
  // Never use unbudgeted paid X reads merely because dual-account monitoring
  // is OFF. AI/knowledge analysis can continue without fresh X API calls.
  const policy=await loadOwnerXMonitoringPolicy();
  const sync=await runMultiXSync(policy);

  let analysis: unknown;
  try {
    analysis = await drainPendingBookmarkAnalysis({
      batchSize: options.analysisBatchSize ?? 20,
      concurrency: options.analysisConcurrency ?? 4,
      maxItems: options.analysisMaxItems ?? 500,
      maxDurationMs: options.analysisMaxDurationMs ?? 210_000,
    });
  } catch (error) {
    analysis = {
      attempted: 0,
      completed: 0,
      taxonomyFallback: 0,
      failed: 0,
      passes: 0,
      remaining: true,
      error: error instanceof Error ? error.message : 'analysis-pass-failed',
    };
  }

  let intelligence: unknown;
  try {
    intelligence = await runProactiveLibrary(now);
  } catch (error) {
    intelligence = {
      error: error instanceof Error ? error.message : 'intelligence-pass-failed',
    };
  }

  return {
    ...sync,
    analysis,
    intelligence,
  };
}
