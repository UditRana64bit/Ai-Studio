import { getEnv, isVercelConfigured } from './env.js';
import type { DeploymentStatus } from '../src/types/studio';

interface VercelDeploymentItem {
  uid?: string;
  url?: string;
  state?: string;
  readyState?: string;
  createdAt?: number;
  inspectorUrl?: string;
  meta?: {
    githubCommitSha?: string;
    githubCommitMessage?: string;
  };
}

function normalizeState(raw?: string): DeploymentStatus['state'] {
  switch ((raw ?? '').toUpperCase()) {
    case 'READY':
      return 'READY';
    case 'BUILDING':
    case 'INITIALIZING':
      return 'BUILDING';
    case 'QUEUED':
      return 'QUEUED';
    case 'ERROR':
      return 'ERROR';
    case 'CANCELED':
      return 'CANCELED';
    default:
      return 'UNKNOWN';
  }
}

export async function getLatestDeployment(): Promise<DeploymentStatus> {
  if (!isVercelConfigured()) {
    return { configured: false };
  }

  const env = getEnv();
  try {
    const res = await fetch(
      `https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(env.vercelProjectId)}&limit=1`,
      {
        headers: {
          Authorization: `Bearer ${env.vercelToken}`,
          'User-Agent': 'private-site-studio',
        },
      }
    );

    if (!res.ok) {
      return {
        configured: true,
        state: 'UNKNOWN',
        error: `Vercel API returned HTTP ${res.status}.`,
      };
    }

    const body = (await res.json()) as { deployments?: VercelDeploymentItem[] };
    const latest = body.deployments?.[0];
    if (!latest) {
      return {
        configured: true,
        state: 'UNKNOWN',
        error: 'No deployments found for this project yet.',
      };
    }

    return {
      configured: true,
      state: normalizeState(latest.readyState || latest.state),
      url: latest.url ? `https://${latest.url.replace(/^https?:\/\//, '')}` : undefined,
      createdAt: latest.createdAt ? new Date(latest.createdAt).toISOString() : undefined,
      commitSha: latest.meta?.githubCommitSha?.slice(0, 7),
      commitMessage: latest.meta?.githubCommitMessage?.split('\n')[0],
      inspectorUrl: latest.inspectorUrl,
    };
  } catch (err) {
    return {
      configured: true,
      state: 'UNKNOWN',
      error: err instanceof Error ? err.message : 'Unable to reach Vercel API.',
    };
  }
}
