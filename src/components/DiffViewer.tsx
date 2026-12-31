import { useMemo, useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { computeLineDiff } from '../lib/diff';
import type { FileChange } from '../types/studio';

interface DiffViewerProps {
  change: FileChange;
  maxHeightClass?: string;
}

export function DiffViewer({ change, maxHeightClass = 'max-h-[420px]' }: DiffViewerProps) {
  const [viewMode, setViewMode] = useState<'diff' | 'after'>('diff');
  const [copied, setCopied] = useState(false);

  const diff = useMemo(() => {
    if (change.action === 'delete') {
      return computeLineDiff(change.previousContent ?? '', '');
    }
    return computeLineDiff(change.previousContent ?? '', change.content ?? '');
  }, [change.action, change.previousContent, change.content]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(change.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted iframe
    }
  };

  const actionLabel =
    change.action === 'add'
      ? 'Added'
      : change.action === 'delete'
      ? 'Deleted'
      : 'Modified';

  const actionTextColor =
    change.action === 'add'
      ? 'text-[#15803D]'
      : change.action === 'delete'
      ? 'text-[#B91C1C]'
      : 'text-[#1B4D47]';

  return (
    <div className="border border-[#E3E6EC] rounded-lg bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[#E3E6EC] bg-[#F7F8FA]">
        <div className="min-w-0 flex items-center gap-2 text-xs">
          <span className="font-mono text-[#111827] font-medium truncate">{change.path}</span>
          <span aria-hidden="true" className="text-[#9AA5B5]">·</span>
          <span className={`font-medium shrink-0 ${actionTextColor}`}>{actionLabel}</span>
          <span aria-hidden="true" className="text-[#9AA5B5]">·</span>
          <span className="font-mono tabular-nums text-[#15803D] shrink-0">+{diff.added}</span>
          <span className="font-mono tabular-nums text-[#B91C1C] shrink-0">−{diff.removed}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 bg-[#E9EDF2] rounded-md">
            <button
              type="button"
              onClick={() => setViewMode('diff')}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                viewMode === 'diff'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#526071] hover:text-[#111827]'
              }`}
            >
              Diff
            </button>
            <button
              type="button"
              onClick={() => setViewMode('after')}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                viewMode === 'after'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#526071] hover:text-[#111827]'
              }`}
            >
              Full file
            </button>
          </div>

          {change.action !== 'delete' && (
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy updated file content"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#526071] hover:text-[#111827] border border-[#E3E6EC] bg-white rounded-md transition-colors whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
        </div>
      </div>

      {change.reason && (
        <div className="px-4 py-2 text-xs text-[#526071] border-b border-[#F1F3F6] bg-white">
          {change.reason}
        </div>
      )}

      <div className={`overflow-auto studio-scroll ${maxHeightClass} bg-[#FCFDFE]`}>
        {change.action === 'delete' ? (
          <p className="px-4 py-6 text-xs text-[#526071]">
            This file will be removed from the repository in the next commit.
          </p>
        ) : viewMode === 'after' ? (
          <pre className="p-4 font-mono text-[12px] leading-5 text-[#1F2937] whitespace-pre">
            {change.content}
          </pre>
        ) : (
          <table className="w-full border-collapse font-mono text-[12px] leading-5">
            <tbody>
              {diff.lines.map((line, idx) => {
                const rowBg =
                  line.type === 'add'
                    ? 'bg-[#ECFDF3]'
                    : line.type === 'remove'
                    ? 'bg-[#FEF2F2]'
                    : '';
                const textCol =
                  line.type === 'add'
                    ? 'text-[#14532D]'
                    : line.type === 'remove'
                    ? 'text-[#7F1D1D]'
                    : 'text-[#334155]';
                const gutter = line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' ';

                return (
                  <tr key={idx} className={rowBg}>
                    <td className="w-10 select-none text-right pr-2 pl-2 text-[#94A3B8] tabular-nums border-r border-[#EEF1F5]">
                      {line.oldLine ?? ''}
                    </td>
                    <td className="w-10 select-none text-right pr-2 pl-2 text-[#94A3B8] tabular-nums border-r border-[#EEF1F5]">
                      {line.newLine ?? ''}
                    </td>
                    <td className={`w-5 select-none text-center font-medium ${textCol}`}>
                      {gutter}
                    </td>
                    <td className={`pr-4 whitespace-pre ${textCol}`}>{line.content || ' '}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {diff.truncated && viewMode === 'diff' && (
          <p className="px-4 py-2 text-xs text-[#667589] border-t border-[#E3E6EC] bg-[#F7F8FA]">
            Diff truncated for large file. Switch to Full file to inspect everything.
          </p>
        )}
      </div>
    </div>
  );
}
