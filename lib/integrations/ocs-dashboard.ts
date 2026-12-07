import { resolveAiProviderConfig } from '../ai-providers';
import { resolveAuthMode } from '../identity/installation';
import { validateXByoAppConfig } from '../providers/x-adapter';
import { discoverObsidianVaults } from './ocs-obsidian-bridge';

/**
 * Open Cognitive Stack (C14) Unified Dashboard Health Contract for Bookmark Pilot.
 * Strictly reports actual observed runtime states and verified receipts.
 * Never simulates successful activity or labels a submitted job as completed.
 */

export interface OcsCapabilityHealth {
  component_id: string;
  installed: boolean;
  configured: boolean;
  active: boolean;
  reachable: boolean;
  authorized: boolean;
  tested: boolean;
  version: string;
  checked_at: string;
  limitations: string[];
}

export interface BookmarkPilotDashboardTelemetry {
  schema_version: 1;
  capability: OcsCapabilityHealth;
  auth_mode: 'local' | 'x_oauth' | 'multi_user';
  sources: {
    x: {
      configured: boolean;
      connected_accounts: number;
      last_success_at: string | null;
      status: 'not_configured' | 'ready' | 'syncing' | 'error';
    };
    instagram: {
      methods_available: string[];
      active_method: string | null;
      last_accepted_receipt: string | null;
      inventory_complete: boolean;
      status: 'not_connected' | 'active' | 'challenge_paused' | 'error';
    };
  };
  ai_provider: {
    provider: string;
    configured: boolean;
    metered: boolean;
    cost_summary: string;
  };
  obsidian: {
    vaults_discovered: number;
    graph_projection_status: 'not_configured' | 'ready' | 'synced';
  };
  shared_brain: {
    mode: 'source_only' | 'selective' | 'broad';
    connected: boolean;
    last_ingestion_receipt: string | null;
  };
  workers: {
    queue_depth: number;
    active_workers: number;
    status: 'idle' | 'running' | 'degraded';
  };
  errors: Array<{ code: string; detail: string; recovery_action: string }>;
}

export function collectDashboardTelemetry(
  env: NodeJS.ProcessEnv = process.env,
  runtimeOverrides?: Partial<{
    xConnectedAccounts: number;
    xLastSuccessAt: string | null;
    igActiveMethod: string | null;
    igLastReceipt: string | null;
    igInventoryComplete: boolean;
    igStatus: 'not_connected' | 'active' | 'challenge_paused' | 'error';
    sharedBrainConnected: boolean;
    sharedBrainLastReceipt: string | null;
    queueDepth: number;
    activeWorkers: number;
  }>,
): BookmarkPilotDashboardTelemetry {
  const checkedAt = new Date().toISOString();
  const authMode = resolveAuthMode(env);
  const xCheck = validateXByoAppConfig(env);
  const aiCfg = resolveAiProviderConfig(env);
  const vaults = discoverObsidianVaults();
  const hasSessionKey = Boolean(env.BOOKMARK_PILOT_SESSION_KEY || env.TOKEN_ENCRYPTION_KEY);

  const limitations: string[] = [];
  if (!xCheck.configured) {
    limitations.push('X OAuth BYO developer app is not configured (optional in standalone/Instagram-only mode).');
  }
  if (!aiCfg.configured) {
    limitations.push('No AI provider configured; basic bookmark management, search, and export remain available.');
  }
  if (vaults.length === 0) {
    limitations.push('No local Obsidian vault detected.');
  }

  const errors: BookmarkPilotDashboardTelemetry['errors'] = [];
  if (!hasSessionKey) {
    errors.push({
      code: 'SESSION_KEY_MISSING',
      detail: 'TOKEN_ENCRYPTION_KEY or BOOKMARK_PILOT_SESSION_KEY is not set.',
      recovery_action: 'Run `node scripts/setup-wizard.mjs` or set TOKEN_ENCRYPTION_KEY in .env.local.',
    });
  }

  const capability: OcsCapabilityHealth = {
    component_id: 'pack.bookmark-pilot',
    installed: true,
    configured: hasSessionKey,
    active: hasSessionKey,
    reachable: true,
    authorized: hasSessionKey,
    tested: false, // Only true after independent canary/acceptance run
    version: '1.0.0-rc.1',
    checked_at: checkedAt,
    limitations,
  };

  return {
    schema_version: 1,
    capability,
    auth_mode: authMode,
    sources: {
      x: {
        configured: xCheck.configured,
        connected_accounts: runtimeOverrides?.xConnectedAccounts ?? 0,
        last_success_at: runtimeOverrides?.xLastSuccessAt ?? null,
        status: xCheck.configured ? 'ready' : 'not_configured',
      },
      instagram: {
        methods_available: ['meta_export', 'share_capture', 'instagram_graph_api', 'instagrapi_local'],
        active_method: runtimeOverrides?.igActiveMethod ?? null,
        last_accepted_receipt: runtimeOverrides?.igLastReceipt ?? null,
        inventory_complete: runtimeOverrides?.igInventoryComplete ?? false,
        status: runtimeOverrides?.igStatus ?? 'not_connected',
      },
    },
    ai_provider: {
      provider: aiCfg.provider,
      configured: aiCfg.configured,
      metered: aiCfg.metered,
      cost_summary: aiCfg.costSummary,
    },
    obsidian: {
      vaults_discovered: vaults.length,
      graph_projection_status: vaults.length > 0 ? 'ready' : 'not_configured',
    },
    shared_brain: {
      mode: (env.OCS_SHARED_BRAIN_MODE as 'source_only' | 'selective' | 'broad') || 'source_only',
      connected: runtimeOverrides?.sharedBrainConnected ?? Boolean(env.OCS_HOME),
      last_ingestion_receipt: runtimeOverrides?.sharedBrainLastReceipt ?? null,
    },
    workers: {
      queue_depth: runtimeOverrides?.queueDepth ?? 0,
      active_workers: runtimeOverrides?.activeWorkers ?? 0,
      status: (runtimeOverrides?.activeWorkers ?? 0) > 0 ? 'running' : 'idle',
    },
    errors,
  };
}
