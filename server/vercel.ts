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

async function fetchDeployments(
  token: string,
  projectId: string,
  teamParam?: { key: 'teamId' | 'slug'; value: string }
): Promise<Response> {
  const params = new URLSearchParams({ projectId, limit: '1' });
  if (teamParam?.value) {
    params.set(teamParam.key, teamParam.value);
  }
  return fetch(`https://api.vercel.com/v6/deployments?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'User-Agent': 'private-site-studio',
    },
  });
}

async function extractVercelError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string }; message?: string };
    const detail = body?.error?.message || body?.message;
    if (detail) return detail;
  } catch {
    // Ignore parse error
  }
  return `Vercel API returned HTTP ${res.status}.`;
}

export async function getLatestDeployment(): Promise<DeploymentStatus> {
  if (!isVercelConfigured()) {
    return { configured: false };
  }

  const env = getEnv();
  const explicitTeam = env.vercelTeamId
    ? {
        key: (env.vercelTeamId.startsWith('team_') ? 'teamId' : 'slug') as 'teamId' | 'slug',
        value: env.vercelTeamId,
      }
    : undefined;

  try {
    let res = await fetchDeployments(env.vercelToken, env.vercelProjectId, explicitTeam);

    // If teamId wasn't provided and Vercel returned 403/404, try discovering accessible teams automatically.
    if (!res.ok && !explicitTeam && (res.status === 403 || res.status === 404)) {
      const teamsRes = await fetch('https://api.vercel.com/v2/teams?limit=10', {
        headers: {
          Authorization: `Bearer ${env.vercelToken}`,
          'User-Agent': 'private-site-studio',
        },
      });
      if (teamsRes.ok) {
        const teamsBody = (await teamsRes.json()) as {
          teams?: Array<{ id?: string; slug?: string }>;
        };
        for (const team of teamsBody.teams ?? []) {
          if (!team.id) continue;
          const retryRes = await fetchDeployments(env.vercelToken, env.vercelProjectId, {
            key: 'teamId',
            value: team.id,
          });
          if (retryRes.ok) {
            res = retryRes;
            break;
          }
        }
      }
    }

    if (!res.ok) {
      const detail = await extractVercelError(res);
      return {
        configured: true,
        state: 'UNKNOWN',
        error:
          res.status === 403
            ? `${detail} Check that VERCEL_TOKEN scope includes this project's team.`
            : detail,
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
