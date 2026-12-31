export interface DiffLine {
  type: 'equal' | 'add' | 'remove';
  content: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
  truncated: boolean;
}

/**
 * Lightweight LCS line diff bounded for snappy browser rendering.
 */
export function computeLineDiff(beforeRaw: string, afterRaw: string): DiffResult {
  const beforeLines = beforeRaw ? beforeRaw.replace(/\r\n/g, '\n').split('\n') : [];
  const afterLines = afterRaw ? afterRaw.replace(/\r\n/g, '\n').split('\n') : [];

  // Fallback for very large files to keep UI instantaneous
  const MAX_MATRIX_CELLS = 180_000;
  if (beforeLines.length * afterLines.length > MAX_MATRIX_CELLS) {
    const lines: DiffLine[] = [];
    const maxLen = Math.max(beforeLines.length, afterLines.length);
    const limit = Math.min(maxLen, 350);
    let added = 0;
    let removed = 0;
    for (let i = 0; i < limit; i++) {
      const a = beforeLines[i];
      const b = afterLines[i];
      if (a === b && a !== undefined) {
        lines.push({ type: 'equal', content: a, oldLine: i + 1, newLine: i + 1 });
      } else {
        if (a !== undefined) {
          lines.push({ type: 'remove', content: a, oldLine: i + 1 });
          removed += 1;
        }
        if (b !== undefined) {
          lines.push({ type: 'add', content: b, newLine: i + 1 });
          added += 1;
        }
      }
    }
    return { lines, added, removed, truncated: maxLen > limit };
  }

  const m = beforeLines.length;
  const n = afterLines.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (beforeLines[i] === afterLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;

  while (i < m && j < n) {
    if (beforeLines[i] === afterLines[j]) {
      lines.push({ type: 'equal', content: beforeLines[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'remove', content: beforeLines[i], oldLine: i + 1 });
      removed++;
      i++;
    } else {
      lines.push({ type: 'add', content: afterLines[j], newLine: j + 1 });
      added++;
      j++;
    }
  }
  while (i < m) {
    lines.push({ type: 'remove', content: beforeLines[i], oldLine: i + 1 });
    removed++;
    i++;
  }
  while (j < n) {
    lines.push({ type: 'add', content: afterLines[j], newLine: j + 1 });
    added++;
    j++;
  }

  return { lines, added, removed, truncated: false };
}
