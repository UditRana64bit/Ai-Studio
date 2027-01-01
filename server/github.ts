import { getEnv, isGitHubConfigured } from './env.js';
import type { CommitEntry, FileChange, RepoFileSummary } from '../src/types/studio';

const GITHUB_API = 'https://api.github.com';

const FORBIDDEN_PATHS = new Set(['.git', '.env', '.env.local', '.env.production', 'package-lock.json']);

export function validateRepoPath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!cleaned) {
    throw new Error('File path cannot be empty.');
  }
  if (cleaned.includes('\0') || cleaned.includes('..')) {
    throw new Error(`Unsafe file path rejected: "${rawPath}"`);
  }
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new Error(`Invalid file path: "${rawPath}"`);
  }
  for (const seg of segments) {
    if (seg === '.git' || seg === 'node_modules') {
      throw new Error(`Editing "${cleaned}" is not permitted.`);
    }
  }
  if (FORBIDDEN_PATHS.has(segments[segments.length - 1])) {
    throw new Error(`Editing "${cleaned}" is not permitted.`);
  }
  return segments.join('/');
}

export function validateBranchName(rawBranch: string): string {
  const cleaned = rawBranch.trim();
  if (!cleaned || cleaned.length > 100) {
    throw new Error('Invalid branch name.');
  }
  if (
    !/^[A-Za-z0-9._/-]+$/.test(cleaned) ||
    cleaned.includes('..') ||
    cleaned.startsWith('/') ||
    cleaned.endsWith('/') ||
    cleaned.endsWith('.lock')
  ) {
    throw new Error(`Branch name "${rawBranch}" contains invalid characters.`);
  }
  return cleaned;
}

function getRepoMeta() {
  if (!isGitHubConfigured()) {
    throw new Error(
      'GitHub is not configured yet. Set GITHUB_TOKEN, GITHUB_OWNER, and GITHUB_REPO in your server environment.'
    );
  }
  const env = getEnv();
  return {
    token: env.githubToken,
    owner: env.githubOwner,
    repo: env.githubRepo,
    branch: env.githubBranch,
  };
}

async function ghRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { token } = getRepoMeta();
  const res = await fetch(`${GITHUB_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'private-site-studio',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.json()) as { message?: string };
      if (body?.message) detail = body.message;
    } catch {
      detail = await res.text().catch(() => '');
    }
    if (res.status === 401) {
      throw new Error('GitHub token was rejected (401). Check GITHUB_TOKEN permissions and expiry.');
    }
    if (res.status === 403) {
      throw new Error(
        `GitHub access denied (403): ${detail || 'Ensure GITHUB_TOKEN has Contents: Read & Write.'}`
      );
    }
    if (res.status === 404) {
      throw new Error(
        `GitHub resource not found (404): ${detail || 'Check GITHUB_OWNER, GITHUB_REPO, and GITHUB_BRANCH.'}`
      );
    }
    throw new Error(`GitHub API error (${res.status}): ${detail || res.statusText}`);
  }

  return (await res.json()) as T;
}

export async function getBranchHeadSha(branch?: string): Promise<string> {
  const meta = getRepoMeta();
  const targetBranch = validateBranchName(branch ?? meta.branch);
  const data = await ghRequest<{ object: { sha: string } }>(
    `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/ref/heads/${encodeURIComponent(targetBranch)}`
  );
  return data.object.sha;
}

export async function getCommitTreeSha(commitSha: string): Promise<string> {
  const meta = getRepoMeta();
  const data = await ghRequest<{ tree: { sha: string } }>(
    `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/commits/${encodeURIComponent(commitSha)}`
  );
  return data.tree.sha;
}

export async function getRepoTree(ref?: string): Promise<RepoFileSummary[]> {
  const meta = getRepoMeta();
  const branch = ref ? validateBranchName(ref) : meta.branch;
  const headSha = await getBranchHeadSha(branch);
  const treeSha = await getCommitTreeSha(headSha);
  const data = await ghRequest<{
    tree: Array<{ path: string; type: 'blob' | 'tree'; size?: number }>;
    truncated?: boolean;
  }>(
    `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`
  );

  return (data.tree ?? [])
    .filter(
      (item) =>
        item.type === 'blob' &&
        !item.path.startsWith('.git/') &&
        !item.path.startsWith('node_modules/') &&
        !item.path.startsWith('dist/')
    )
    .map((item) => ({
      path: item.path,
      size: item.size ?? 0,
      type: item.type,
    }));
}

export async function getFileContent(
  filePath: string,
  ref?: string
): Promise<{ path: string; content: string; sha: string } | null> {
  const meta = getRepoMeta();
  const safePath = validateRepoPath(filePath);
  const encodedPath = safePath.split('/').map(encodeURIComponent).join('/');
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : `?ref=${encodeURIComponent(meta.branch)}`;
  const url = `${GITHUB_API}/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/contents/${encodedPath}${query}`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${meta.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'private-site-studio',
    },
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.json()) as { message?: string };
      detail = body.message ?? '';
    } catch {
      detail = '';
    }
    throw new Error(`Failed to read ${safePath} (${res.status}): ${detail || res.statusText}`);
  }

  const data = (await res.json()) as {
    type?: string;
    content?: string;
    encoding?: string;
    sha: string;
    path: string;
  };
  if (data.type !== 'file' || typeof data.content !== 'string') return null;
  const decoded =
    data.encoding === 'base64'
      ? Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8')
      : data.content;
  return {
    path: data.path,
    content: decoded,
    sha: data.sha,
  };
}

export async function getMultipleFiles(
  paths: string[],
  ref?: string
): Promise<Record<string, string>> {
  const results: Record<string, string> = {};
  const uniquePaths = Array.from(new Set(paths)).slice(0, 24);
  await Promise.all(
    uniquePaths.map(async (p) => {
      try {
        const file = await getFileContent(p, ref);
        if (file) {
          results[file.path] = file.content;
        }
      } catch {
        // Skip unreadable individual optional files; caller checks presence
      }
    })
  );
  return results;
}

export async function getCommits(perPage = 25, branch?: string): Promise<CommitEntry[]> {
  const meta = getRepoMeta();
  const targetBranch = validateBranchName(branch ?? meta.branch);
  const clamped = Math.max(1, Math.min(50, perPage));
  const data = await ghRequest<
    Array<{
      sha: string;
      html_url: string;
      commit: {
        message: string;
        author: { name: string; date: string };
      };
    }>
  >(
    `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/commits?sha=${encodeURIComponent(targetBranch)}&per_page=${clamped}`
  );

  return (data ?? []).map((c) => ({
    sha: c.sha,
    shortSha: c.sha.slice(0, 7),
    message: (c.commit?.message ?? '').split('\n')[0] || 'Untitled commit',
    authorName: c.commit?.author?.name ?? 'Unknown',
    date: c.commit?.author?.date ?? '',
    htmlUrl: c.html_url,
  }));
}

export interface AtomicCommitResult {
  commitSha: string;
  shortSha: string;
  branch: string;
  htmlUrl: string;
  filesCommitted: number;
  previewBranchCreated: boolean;
}

/**
 * Commits multiple file additions, modifications, and deletions in ONE atomic Git commit
 * using GitHub's Git Data API (blobs -> tree -> commit -> ref update/create).
 */
export async function atomicCommit(params: {
  message: string;
  changes: FileChange[];
  targetBranch?: string;
  createBranch?: boolean;
}): Promise<AtomicCommitResult> {
  const meta = getRepoMeta();
  if (!params.changes.length) {
    throw new Error('There are no staged changes to publish.');
  }

  const baseBranch = meta.branch;
  const targetBranch = validateBranchName(params.targetBranch ?? baseBranch);
  const baseCommitSha = await getBranchHeadSha(baseBranch);
  const baseTreeSha = await getCommitTreeSha(baseCommitSha);

  const treeEntries: Array<{
    path: string;
    mode: '100644';
    type: 'blob';
    sha: string | null;
  }> = [];

  for (const change of params.changes) {
    const safePath = validateRepoPath(change.path);
    if (change.action === 'delete') {
      treeEntries.push({
        path: safePath,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
      continue;
    }

    const blob = await ghRequest<{ sha: string }>(
      `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/blobs`,
      {
        method: 'POST',
        body: JSON.stringify({
          content: change.content,
          encoding: change.encoding === 'base64' ? 'base64' : 'utf-8',
        }),
      }
    );

    treeEntries.push({
      path: safePath,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }

  const tree = await ghRequest<{ sha: string }>(
    `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/trees`,
    {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeEntries,
      }),
    }
  );

  const commit = await ghRequest<{ sha: string; html_url: string }>(
    `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: params.message.trim() || 'Update site via Private Site Studio',
        tree: tree.sha,
        parents: [baseCommitSha],
      }),
    }
  );

  if (params.createBranch && targetBranch !== baseBranch) {
    await ghRequest(
      `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/refs`,
      {
        method: 'POST',
        body: JSON.stringify({
          ref: `refs/heads/${targetBranch}`,
          sha: commit.sha,
        }),
      }
    );
  } else {
    await ghRequest(
      `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/refs/heads/${encodeURIComponent(targetBranch)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          sha: commit.sha,
          force: false,
        }),
      }
    );
  }

  return {
    commitSha: commit.sha,
    shortSha: commit.sha.slice(0, 7),
    branch: targetBranch,
    htmlUrl:
      commit.html_url ||
      `https://github.com/${meta.owner}/${meta.repo}/commit/${commit.sha}`,
    filesCommitted: params.changes.length,
    previewBranchCreated: Boolean(params.createBranch && targetBranch !== baseBranch),
  };
}

/**
 * Safely reverts the live branch to a previous commit by creating a NEW commit
 * whose tree matches the selected commit SHA (non-destructive; Vercel redeploys automatically).
 */
export async function revertToCommit(targetSha: string): Promise<AtomicCommitResult> {
  const meta = getRepoMeta();
  const cleanSha = targetSha.trim();
  if (!/^[0-9a-fA-F]{7,40}$/.test(cleanSha)) {
    throw new Error('Invalid commit SHA.');
  }

  const currentHeadSha = await getBranchHeadSha(meta.branch);
  const targetTreeSha = await getCommitTreeSha(cleanSha);

  const commit = await ghRequest<{ sha: string; html_url: string }>(
    `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: `Revert site to ${cleanSha.slice(0, 7)} via Private Site Studio`,
        tree: targetTreeSha,
        parents: [currentHeadSha],
      }),
    }
  );

  await ghRequest(
    `/repos/${encodeURIComponent(meta.owner)}/${encodeURIComponent(meta.repo)}/git/refs/heads/${encodeURIComponent(meta.branch)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        sha: commit.sha,
        force: false,
      }),
    }
  );

  return {
    commitSha: commit.sha,
    shortSha: commit.sha.slice(0, 7),
    branch: meta.branch,
    htmlUrl:
      commit.html_url ||
      `https://github.com/${meta.owner}/${meta.repo}/commit/${commit.sha}`,
    filesCommitted: 0,
    previewBranchCreated: false,
  };
}
