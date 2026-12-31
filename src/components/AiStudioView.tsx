import { useRef, useState, type FormEvent } from 'react';
import {
  Send,
  GitBranch,
  Trash2,
  Loader2,
  ExternalLink,
  X,
  FileCode2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useToast } from './Toast';
import { DiffViewer } from './DiffViewer';
import type {
  ChatMessage,
  FileChange,
  StudioConfig,
  StudioSchema,
} from '../types/studio';

const STARTER_PROMPTS = [
  'Transform the whole site into a New Year’s Eve page with navy and gold and add a live countdown section.',
  'Soften the typography and add a compact favorite-song card below the main note.',
  'Redesign the layout as a calm minimalist anniversary timeline with three memories.',
];

interface AiStudioViewProps {
  config: StudioConfig;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  stagedDraft: FileChange[];
  setStagedDraft: React.Dispatch<React.SetStateAction<FileChange[]>>;
  onSchemaUpdated: (schema: StudioSchema) => void;
  onPublished: (commitSha: string) => void;
}

export function AiStudioView({
  config,
  messages,
  setMessages,
  stagedDraft,
  setStagedDraft,
  onSchemaUpdated,
  onPublished,
}: AiStudioViewProps) {
  const { notify } = useToast();
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [rightTab, setRightTab] = useState<'diff' | 'preview'>('diff');
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [publishingMode, setPublishingMode] = useState<'live' | 'preview-branch' | null>(null);
  const [showBranchPrompt, setShowBranchPrompt] = useState(false);
  const [branchName, setBranchName] = useState(
    `preview/studio-${new Date().toISOString().slice(0, 10)}`
  );
  const [lastPreviewBranch, setLastPreviewBranch] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const activeChange =
    stagedDraft.find((c) => c.path === selectedPath) ?? stagedDraft[0] ?? null;

  const scrollToBottom = () => {
    window.setTimeout(() => {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  const handleSend = async (e?: FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    const prompt = (overrideText ?? input).trim();
    if (!prompt || thinking) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: prompt,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setThinking(true);
    scrollToBottom();

    try {
      const res = await apiRequest<{
        reply: string;
        edits: FileChange[];
        updatedSchema?: StudioSchema;
      }>('/api/studio-chat', {
        method: 'POST',
        body: JSON.stringify({
          instruction: prompt,
          history: messages.map((m) => ({ role: m.role, content: m.content })),
          stagedDraft,
        }),
      });

      // Merge returned edits into staged draft queue (replace same path, preserve others)
      if (res.edits.length > 0) {
        setStagedDraft((prev) => {
          const byPath = new Map<string, FileChange>();
          for (const item of prev) byPath.set(item.path, item);
          for (const edit of res.edits) {
            const existing = byPath.get(edit.path);
            byPath.set(edit.path, {
              ...edit,
              previousContent: existing?.previousContent ?? edit.previousContent ?? '',
            });
          }
          return Array.from(byPath.values());
        });
        setSelectedPath(res.edits[0].path);
        setRightTab('diff');
      }

      if (res.updatedSchema) {
        onSchemaUpdated(res.updatedSchema);
      }

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        timestamp: new Date().toISOString(),
        changedFiles: res.edits.map((e) => ({
          path: e.path,
          action: e.action,
          reason: e.reason,
        })),
        schemaUpdated: Boolean(res.updatedSchema),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      scrollToBottom();

      if (res.edits.length > 0) {
        notify(
          'info',
          `Staged ${res.edits.length} file ${res.edits.length === 1 ? 'change' : 'changes'}`,
          res.updatedSchema
            ? `Adaptive Daily Form will update to ${res.updatedSchema.siteType} when published.`
            : 'Review the diff before publishing.'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete chat edit.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: `Could not apply that instruction: ${msg}`,
          timestamp: new Date().toISOString(),
        },
      ]);
      notify('error', 'AI Studio error', msg);
      scrollToBottom();
    } finally {
      setThinking(false);
    }
  };

  const handleRemoveFile = (pathToRemove: string) => {
    setStagedDraft((prev) => prev.filter((c) => c.path !== pathToRemove));
    if (selectedPath === pathToRemove) setSelectedPath('');
  };

  const handleClearDraft = () => {
    setStagedDraft([]);
    setSelectedPath('');
    notify('info', 'Draft cleared', 'Removed all uncommitted file changes.');
  };

  const handlePublish = async (mode: 'live' | 'preview-branch') => {
    if (stagedDraft.length === 0) return;
    setPublishingMode(mode);
    try {
      const lastUserPrompt = [...messages].reverse().find((m) => m.role === 'user')?.content;
      const commitSummary = lastUserPrompt
        ? `Studio update: ${lastUserPrompt.slice(0, 72)}`
        : 'Redesign update via Private Site Studio';

      const res = await apiRequest<{
        commitSha: string;
        shortSha: string;
        branch: string;
        filesCommitted: number;
        previewBranchCreated: boolean;
      }>('/api/publish', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          branchName: mode === 'preview-branch' ? branchName.trim() : undefined,
          message: commitSummary,
          changes: stagedDraft,
        }),
      });

      if (mode === 'live') {
        const schemaChange = stagedDraft.find(
          (c) => c.path === 'studio-schema.json' && c.action !== 'delete'
        );
        if (schemaChange) {
          try {
            onSchemaUpdated(JSON.parse(schemaChange.content) as StudioSchema);
          } catch {
            // Keep existing schema if parse fails
          }
        }
        setStagedDraft([]);
        setSelectedPath('');
        onPublished(res.shortSha);
        notify(
          'success',
          'Published in one atomic commit',
          `${res.filesCommitted} files committed as ${res.shortSha} on ${res.branch}.`
        );
      } else {
        setLastPreviewBranch(res.branch);
        setShowBranchPrompt(false);
        notify(
          'success',
          'Preview branch created',
          `Committed ${res.filesCommitted} files to ${res.branch} (${res.shortSha}).`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to publish draft.';
      notify('error', 'Publish failed', msg);
    } finally {
      setPublishingMode(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top workspace toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#E3E6EC]">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827]">
            Mini AI Studio
          </h1>
          <p className="text-sm text-[#526071] mt-0.5">
            Describe layout, copy, or full-site redesigns. Edits queue safely here until you commit them together.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {stagedDraft.length > 0 && (
            <button
              type="button"
              onClick={handleClearDraft}
              disabled={publishingMode !== null}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E3E6EC] bg-white hover:bg-[#F7F8FA] text-xs font-medium text-[#526071] hover:text-[#B91C1C] transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Draft
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowBranchPrompt((prev) => !prev)}
            disabled={stagedDraft.length === 0 || publishingMode !== null || !config.githubConfigured}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-[#D4DAE3] bg-white hover:bg-[#F7F8FA] disabled:opacity-50 text-xs font-medium text-[#111827] transition-colors whitespace-nowrap"
          >
            <GitBranch className="w-3.5 h-3.5" />
            Create Preview Branch
          </button>
          <button
            type="button"
            onClick={() => void handlePublish('live')}
            disabled={stagedDraft.length === 0 || publishingMode !== null || !config.githubConfigured}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#1B4D47] hover:bg-[#143A35] disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            {publishingMode === 'live' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            Publish to Live Site
            {stagedDraft.length > 0 ? ` (${stagedDraft.length})` : ''}
          </button>
        </div>
      </div>

      {/* Optional inline preview branch creator */}
      {showBranchPrompt && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 bg-white border border-[#D4DAE3] rounded-xl">
          <div className="flex-1 min-w-0">
            <label htmlFor="preview-branch-name" className="block text-xs font-medium text-[#334155] mb-1">
              Preview branch name
            </label>
            <input
              id="preview-branch-name"
              type="text"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="preview/new-year-theme"
              className="w-full h-9 px-3 rounded-lg border border-[#D4DAE3] font-mono text-xs text-[#111827] focus:border-[#1B4D47] focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2 sm:pt-5 shrink-0">
            <button
              type="button"
              onClick={() => void handlePublish('preview-branch')}
              disabled={publishingMode === 'preview-branch' || !branchName.trim()}
              className="h-9 px-4 rounded-lg bg-[#111827] hover:bg-[#1F2937] disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
            >
              {publishingMode === 'preview-branch' ? 'Creating...' : 'Commit branch'}
            </button>
            <button
              type="button"
              onClick={() => setShowBranchPrompt(false)}
              className="h-9 px-3 rounded-lg border border-[#E3E6EC] text-xs font-medium text-[#526071] hover:text-[#111827]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {lastPreviewBranch && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-[#EAF2F1] border border-[#1B4D47]/20 text-xs text-[#1B4D47]">
          <span>
            Preview branch created: <code className="font-mono font-medium">{lastPreviewBranch}</code>
          </span>
          {config.owner && config.repo && (
            <a
              href={`https://github.com/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/tree/${encodeURIComponent(lastPreviewBranch)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium underline shrink-0"
            >
              View on GitHub <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}

      {/* Split-screen workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left pane: Chat */}
        <div className="lg:col-span-5 flex flex-col bg-white border border-[#E3E6EC] rounded-xl overflow-hidden h-[640px]">
          <div className="px-4 py-3 border-b border-[#E3E6EC] flex items-center justify-between text-xs text-[#526071]">
            <span className="font-medium text-[#111827]">Repository Chat</span>
            <span className="font-mono">
              {config.githubConfigured ? `${config.owner}/${config.repo}` : 'Repo not connected'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto studio-scroll p-4 space-y-4">
            {messages.length === 0 ? (
              <div className="space-y-4 py-4">
                <p className="text-sm text-[#526071] leading-relaxed">
                  Tell me how you want to evolve the website. I read your live repository files and stage complete edits here—including updating{' '}
                  <code className="font-mono text-xs text-[#111827]">studio-schema.json</code> automatically when the site theme shifts.
                </p>
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#667589]">Try a prompt</p>
                  {STARTER_PROMPTS.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => void handleSend(undefined, sample)}
                      disabled={thinking || !config.githubConfigured || !config.geminiConfigured}
                      className="w-full text-left px-3.5 py-2.5 rounded-lg border border-[#E3E6EC] hover:border-[#1B4D47]/40 hover:bg-[#F7F8FA] disabled:opacity-50 text-xs text-[#334155] leading-relaxed transition-colors"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-[92%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-[#1B4D47] text-white'
                        : 'bg-[#F4F6F8] text-[#111827]'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                    {msg.changedFiles && msg.changedFiles.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-black/10 space-y-1">
                        {msg.changedFiles.map((f) => (
                          <button
                            key={f.path}
                            type="button"
                            onClick={() => {
                              setSelectedPath(f.path);
                              setRightTab('diff');
                            }}
                            className="flex items-center gap-1.5 text-left font-mono text-[11px] text-[#1B4D47] hover:underline"
                          >
                            <FileCode2 className="w-3 h-3 shrink-0" />
                            <span className="truncate">{f.path}</span>
                            <span className="text-[#667589] font-sans">· {f.action}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {msg.schemaUpdated && (
                      <p className="mt-2 text-[11px] font-medium text-[#15803D]">
                        Adaptive Daily Form schema included in this draft.
                      </p>
                    )}
                  </div>
                </div>
              ))
            )}
            {thinking && (
              <div className="flex items-center gap-2 text-xs text-[#526071] px-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1B4D47]" />
                Reading repository files and preparing staged edits...
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <form
            onSubmit={handleSend}
            className="p-3 border-t border-[#E3E6EC] bg-[#FCFDFE] flex items-end gap-2"
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                config.githubConfigured
                  ? 'Describe changes to make across the site...'
                  : 'Connect GitHub env vars to edit repo files'
              }
              disabled={!config.githubConfigured || !config.geminiConfigured}
              className="flex-1 px-3 py-2 rounded-lg border border-[#D4DAE3] bg-white text-sm text-[#111827] placeholder:text-[#8A97A8] focus:border-[#1B4D47] focus:outline-none focus:ring-2 focus:ring-[#1B4D47]/15 resize-none disabled:bg-[#F1F3F6]"
            />
            <button
              type="submit"
              aria-label="Send instruction"
              disabled={thinking || !input.trim() || !config.githubConfigured || !config.geminiConfigured}
              className="h-10 w-10 shrink-0 inline-flex items-center justify-center rounded-lg bg-[#1B4D47] hover:bg-[#143A35] disabled:opacity-45 text-white transition-colors"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>

        {/* Right pane: Staged Draft Diff Inspector / Live Site Preview */}
        <div className="lg:col-span-7 flex flex-col bg-white border border-[#E3E6EC] rounded-xl overflow-hidden h-[640px]">
          <div className="px-4 py-2.5 border-b border-[#E3E6EC] flex items-center justify-between gap-4 bg-[#F7F8FA]">
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#E6EAF0] rounded-md">
              <button
                type="button"
                onClick={() => setRightTab('diff')}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                  rightTab === 'diff'
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#526071] hover:text-[#111827]'
                }`}
              >
                Staged Changes ({stagedDraft.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('preview')}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                  rightTab === 'preview'
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#526071] hover:text-[#111827]'
                }`}
              >
                Live Site
              </button>
            </div>

            {rightTab === 'preview' && config.liveSiteUrl && (
              <a
                href={config.liveSiteUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4D47] hover:underline whitespace-nowrap"
              >
                Open Live Site <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>

          {rightTab === 'diff' ? (
            <div className="flex-1 overflow-y-auto studio-scroll p-4 space-y-4">
              {stagedDraft.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12 space-y-2">
                  <p className="font-display text-base font-semibold text-[#111827]">
                    No staged changes yet
                  </p>
                  <p className="text-sm text-[#526071] max-w-sm leading-relaxed">
                    Send an instruction on the left to inspect every added, modified, or deleted file here before committing.
                  </p>
                </div>
              ) : (
                <>
                  {/* Staged file queue */}
                  <div className="divide-y divide-[#F1F3F6] border border-[#E3E6EC] rounded-lg overflow-hidden">
                    {stagedDraft.map((item) => {
                      const active = activeChange?.path === item.path;
                      const actionColor =
                        item.action === 'add'
                          ? 'text-[#15803D]'
                          : item.action === 'delete'
                          ? 'text-[#B91C1C]'
                          : 'text-[#1B4D47]';
                      return (
                        <div
                          key={item.path}
                          className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs transition-colors ${
                            active ? 'bg-[#EAF2F1]/70' : 'bg-white hover:bg-[#F7F8FA]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedPath(item.path)}
                            className="flex-1 min-w-0 flex items-center gap-2 text-left"
                          >
                            <span className="font-mono font-medium text-[#111827] truncate">
                              {item.path}
                            </span>
                            <span aria-hidden="true" className="text-[#9AA5B5]">·</span>
                            <span className={`font-medium shrink-0 capitalize ${actionColor}`}>
                              {item.action}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveFile(item.path)}
                            aria-label={`Remove ${item.path} from draft`}
                            className="p-1 text-[#667589] hover:text-[#B91C1C] transition-colors shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {activeChange && (
                    <DiffViewer change={activeChange} maxHeightClass="max-h-[380px]" />
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="flex-1 bg-[#F1F3F6] relative">
              {config.liveSiteUrl ? (
                <iframe
                  title="Live website preview"
                  src={config.liveSiteUrl}
                  sandbox="allow-scripts allow-same-origin allow-forms"
                  className="w-full h-full border-0 bg-white"
                />
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center p-8 space-y-2">
                  <p className="font-display text-base font-semibold text-[#111827]">
                    Live site URL not set
                  </p>
                  <p className="text-sm text-[#526071] max-w-sm">
                    Add <code className="font-mono text-xs">LIVE_SITE_URL</code> in your server environment to preview your deployed website directly here.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
