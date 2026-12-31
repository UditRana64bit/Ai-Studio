import { useCallback, useEffect, useState } from 'react';
import {
  RefreshCw,
  Wand2,
  Send,
  Loader2,
  ChevronDown,
  ChevronUp,
  Check,
  Image as ImageIcon,
} from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useToast } from './Toast';
import { DiffViewer } from './DiffViewer';
import type {
  FormGenerateResult,
  OccasionMode,
  StudioConfig,
  StudioSchema,
  StudioSchemaField,
} from '../types/studio';

const MODES: OccasionMode[] = [
  'Daily Flirt',
  'Birthday',
  'Apology',
  'Anniversary',
  'New Year',
  'Custom Event',
];

function buildInitialValues(fields: StudioSchemaField[]): Record<string, string> {
  const next: Record<string, string> = {};
  for (const field of fields) {
    if (field.defaultValue) {
      next[field.key] = field.defaultValue;
    } else if (field.type === 'date') {
      next[field.key] = new Date().toISOString().slice(0, 10);
    } else if (field.type === 'select' && field.options?.length) {
      next[field.key] = field.options[0];
    } else if (field.type === 'color') {
      next[field.key] = '#7B9E89';
    } else {
      next[field.key] = '';
    }
  }
  return next;
}

interface DailyFormViewProps {
  config: StudioConfig;
  syncedSchema: StudioSchema | null;
  onSchemaUpdated: (schema: StudioSchema) => void;
  onPublished: (commitSha: string) => void;
}

export function DailyFormView({
  config,
  syncedSchema,
  onSchemaUpdated,
  onPublished,
}: DailyFormViewProps) {
  const { notify } = useToast();
  const [mode, setMode] = useState<OccasionMode>('Daily Flirt');
  const [activeSchema, setActiveSchema] = useState<StudioSchema | null>(syncedSchema);
  const [schemaSource, setSchemaSource] = useState<'repo' | 'default' | 'custom'>('default');
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [syncingSchema, setSyncingSchema] = useState(false);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [customEventDesc, setCustomEventDesc] = useState('');
  const [suggestingFields, setSuggestingFields] = useState(false);
  const [includeIllustration, setIncludeIllustration] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [preview, setPreview] = useState<FormGenerateResult | null>(null);
  const [showDiffs, setShowDiffs] = useState(false);
  const [activeDiffPath, setActiveDiffPath] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadSchemaForMode = useCallback(
    async (targetMode: OccasionMode, preferRepo: boolean) => {
      setSchemaLoading(true);
      setErrorMsg('');
      try {
        const res = await apiRequest<{
          exists: boolean;
          source: 'repo' | 'default';
          schema: StudioSchema;
          warning?: string;
        }>(`/api/studio/schema?mode=${encodeURIComponent(targetMode)}`);

        if (preferRepo && res.exists && res.source === 'repo') {
          setActiveSchema(res.schema);
          setSchemaSource('repo');
          setFormValues(buildInitialValues(res.schema.fields));
          onSchemaUpdated(res.schema);
        } else if (preferRepo && !res.exists) {
          setActiveSchema(res.schema);
          setSchemaSource('default');
          setFormValues(buildInitialValues(res.schema.fields));
        } else {
          // User explicitly picked a mode tab — fetch that mode's clean default template
          const modeRes = await apiRequest<{ schema: StudioSchema }>(
            `/api/studio/schema?mode=${encodeURIComponent(targetMode)}`
          );
          // If repo schema exists and matches targetMode, use repo schema; otherwise load clean fallback
          if (res.exists && res.schema.siteType.toLowerCase() === targetMode.toLowerCase()) {
            setActiveSchema(res.schema);
            setSchemaSource('repo');
            setFormValues(buildInitialValues(res.schema.fields));
          } else {
            // Request built-in mode template without overwriting repo schema
            const fallbackFields = getFallbackModeSchema(targetMode);
            setActiveSchema(fallbackFields);
            setSchemaSource('default');
            setFormValues(buildInitialValues(fallbackFields.fields));
          }
          void modeRes;
        }
      } catch (err) {
        const fallback = getFallbackModeSchema(targetMode);
        setActiveSchema(fallback);
        setSchemaSource('default');
        setFormValues(buildInitialValues(fallback.fields));
        if (err instanceof ApiError && err.status !== 401) {
          notify('info', 'Using default form layout', err.message);
        }
      } finally {
        setSchemaLoading(false);
      }
    },
    [notify, onSchemaUpdated]
  );

  // Initial load: fetch studio-schema.json from live target repository
  useEffect(() => {
    void loadSchemaForMode('Daily Flirt', true);
  }, [loadSchemaForMode]);

  // Reflect schema updates pushed by AI Studio chat edits
  useEffect(() => {
    if (syncedSchema) {
      setActiveSchema(syncedSchema);
      setSchemaSource('repo');
      setFormValues(buildInitialValues(syncedSchema.fields));
      const matched = MODES.find(
        (m) => m.toLowerCase() === syncedSchema.siteType.toLowerCase()
      );
      if (matched) setMode(matched);
    }
  }, [syncedSchema]);

  const handleModeSelect = (nextMode: OccasionMode) => {
    setMode(nextMode);
    setPreview(null);
    setErrorMsg('');
    if (
      syncedSchema &&
      syncedSchema.siteType.toLowerCase() === nextMode.toLowerCase()
    ) {
      setActiveSchema(syncedSchema);
      setSchemaSource('repo');
      setFormValues(buildInitialValues(syncedSchema.fields));
    } else {
      const next = getFallbackModeSchema(nextMode);
      setActiveSchema(next);
      setSchemaSource('default');
      setFormValues(buildInitialValues(next.fields));
    }
  };

  const handleSyncFromRepo = async () => {
    setSyncingSchema(true);
    setErrorMsg('');
    try {
      const res = await apiRequest<{
        schema: StudioSchema;
        committed: boolean;
        commitSha?: string;
      }>('/api/studio/schema-sync', {
        method: 'POST',
        body: JSON.stringify({ commit: true }),
      });
      setActiveSchema(res.schema);
      setSchemaSource('repo');
      setFormValues(buildInitialValues(res.schema.fields));
      onSchemaUpdated(res.schema);
      notify(
        'success',
        'Form synced from live site',
        res.commitSha
          ? `Saved studio-schema.json (${res.commitSha}) for ${res.schema.siteType}.`
          : `Adapted form for ${res.schema.siteType}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sync form from live site.';
      setErrorMsg(msg);
      notify('error', 'Sync failed', msg);
    } finally {
      setSyncingSchema(false);
    }
  };

  const handleSuggestFields = async () => {
    if (customEventDesc.trim().length < 4) {
      setErrorMsg('Describe your event in a short sentence first.');
      return;
    }
    setSuggestingFields(true);
    setErrorMsg('');
    try {
      const suggested = await apiRequest<{
        siteType: string;
        title: string;
        fields: StudioSchemaField[];
      }>('/api/suggest-fields', {
        method: 'POST',
        body: JSON.stringify({ description: customEventDesc.trim() }),
      });
      const nextSchema: StudioSchema = {
        siteType: suggested.siteType || 'Custom Event',
        title: suggested.title || 'Custom Event',
        description: customEventDesc.trim(),
        fields: suggested.fields,
      };
      setActiveSchema(nextSchema);
      setSchemaSource('custom');
      setFormValues(buildInitialValues(nextSchema.fields));
      notify('success', 'Form fields updated', `Suggested ${nextSchema.fields.length} fields.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not suggest fields.';
      setErrorMsg(msg);
      notify('error', 'Field suggestion failed', msg);
    } finally {
      setSuggestingFields(false);
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    setErrorMsg('');
    try {
      const res = await apiRequest<FormGenerateResult>('/api/form-generate', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          formData: formValues,
          customEventDescription: mode === 'Custom Event' ? customEventDesc : undefined,
          includeIllustration,
          activeSchema: activeSchema ?? undefined,
        }),
      });
      setPreview(res);
      setActiveDiffPath(res.changes[0]?.path ?? '');
      notify('success', 'Preview ready', 'Review the copy, palette, and diffs before publishing.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not generate preview.';
      setErrorMsg(msg);
      notify('error', 'Generation failed', msg);
    } finally {
      setGenerating(false);
    }
  };

  const handlePublish = async () => {
    if (!preview || preview.changes.length === 0) return;
    setPublishing(true);
    setErrorMsg('');
    try {
      const changesToCommit = [...preview.changes];
      const dateStr = formValues.date || new Date().toISOString().slice(0, 10);
      const res = await apiRequest<{
        commitSha: string;
        shortSha: string;
        branch: string;
        filesCommitted: number;
      }>('/api/publish', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'live',
          message: `Daily update (${mode} · ${dateStr})`,
          changes: changesToCommit,
        }),
      });
      notify(
        'success',
        'Published to live site',
        `Committed ${res.filesCommitted} files in ${res.shortSha} on ${res.branch}.`
      );
      onPublished(res.shortSha);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Publish failed.';
      setErrorMsg(msg);
      notify('error', 'Publish failed', msg);
    } finally {
      setPublishing(false);
    }
  };

  const swatches = preview
    ? [
        { label: 'Paper', hex: preview.palette.paper },
        { label: 'Surface', hex: preview.palette.surface },
        { label: 'Ink', hex: preview.palette.ink, ratio: preview.palette.inkContrast },
        { label: 'Muted Ink', hex: preview.palette.mutedInk, ratio: preview.palette.mutedContrast },
        { label: 'Accent', hex: preview.palette.accent, ratio: preview.palette.accentContrast },
        { label: 'Soft Tint', hex: preview.palette.blush },
        { label: 'Hairline', hex: preview.palette.hairline },
      ]
    : [];

  const activeDiff = preview?.changes.find((c) => c.path === activeDiffPath) ?? preview?.changes[0];

  return (
    <div className="space-y-8">
      {/* Header row with title and schema sync button */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E3E6EC]">
        <div className="space-y-1.5">
          <p className="text-xs text-[#667589]">
            {schemaSource === 'repo'
              ? `Synced with studio-schema.json · ${activeSchema?.siteType ?? mode}`
              : schemaSource === 'custom'
              ? `Custom suggested fields · ${activeSchema?.title ?? mode}`
              : `${mode} template · Ready to generate`}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#111827]">
            Adaptive Daily Form
          </h1>
          <p className="text-sm text-[#526071] max-w-2xl">
            Fill in a few real details to generate fresh copy, a contrast-checked color palette, and updated site files ready for one atomic commit.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSyncFromRepo}
          disabled={syncingSchema || !config.githubConfigured}
          title={
            config.githubConfigured
              ? 'Inspect the target repository and update studio-schema.json'
              : 'Configure GitHub environment variables to sync from repo'
          }
          className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-[#D4DAE3] bg-white hover:bg-[#F7F8FA] disabled:opacity-50 text-xs font-medium text-[#111827] whitespace-nowrap shrink-0 transition-colors"
        >
          {syncingSchema ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          Sync Form from Live Site
        </button>
      </div>

      {/* Mode segmented selector */}
      <div className="overflow-x-auto pb-1">
        <div
          role="tablist"
          aria-label="Occasion mode"
          className="inline-flex items-center gap-1 p-1 bg-[#EAECEF] rounded-lg min-w-max"
        >
          {MODES.map((m) => {
            const selected = mode === m;
            return (
              <button
                key={m}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => handleModeSelect(m)}
                className={`px-3.5 py-2 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                  selected
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#526071] hover:text-[#111827]'
                }`}
              >
                {m}
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-[#B91C1C]/25 bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]"
        >
          {errorMsg}
        </div>
      )}

      {/* Two-column workspace: Form on left, Visual Preview on right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Form column */}
        <section className="lg:col-span-5 bg-white border border-[#E3E6EC] rounded-xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827]">
              {activeSchema?.title ?? mode}
            </h2>
            {activeSchema?.description && (
              <p className="mt-1 text-xs text-[#667589] leading-relaxed">
                {activeSchema.description}
              </p>
            )}
          </div>

          {/* Custom Event description + Suggest Fields */}
          {mode === 'Custom Event' && (
            <div className="pb-5 border-b border-[#E3E6EC] space-y-3">
              <label
                htmlFor="custom-event-desc"
                className="block text-xs font-medium text-[#334155]"
              >
                Describe the occasion or event
              </label>
              <textarea
                id="custom-event-desc"
                rows={3}
                value={customEventDesc}
                onChange={(e) => setCustomEventDesc(e.target.value)}
                placeholder="e.g. Surprise weekend trip to the coast to celebrate her new job, with a packing list and dinner reservation."
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DAE3] text-sm text-[#111827] placeholder:text-[#8A97A8] focus:border-[#1B4D47] focus:outline-none focus:ring-2 focus:ring-[#1B4D47]/15 resize-y"
              />
              <button
                type="button"
                onClick={handleSuggestFields}
                disabled={suggestingFields}
                className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg border border-[#1B4D47]/30 bg-[#EAF2F1] hover:bg-[#DCE9E7] disabled:opacity-60 text-xs font-medium text-[#1B4D47] transition-colors whitespace-nowrap"
              >
                {suggestingFields ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5" />
                )}
                Suggest Fields
              </button>
            </div>
          )}

          {/* Dynamic fields */}
          {schemaLoading ? (
            <div className="space-y-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="space-y-1.5">
                  <div className="h-3 w-28 bg-[#EAECEF] rounded animate-pulse" />
                  <div className="h-10 w-full bg-[#F1F3F6] rounded-lg animate-pulse" />
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              {(activeSchema?.fields ?? []).map((field) => (
                <div key={field.key}>
                  <label
                    htmlFor={`field-${field.key}`}
                    className="flex items-baseline justify-between gap-2 text-xs font-medium text-[#334155] mb-1.5"
                  >
                    <span>
                      {field.label}
                      {field.required && <span className="text-[#B91C1C] ml-0.5">*</span>}
                    </span>
                    {field.targetHint && (
                      <span className="font-normal text-[11px] text-[#7A8798] truncate max-w-[180px]">
                        {field.targetHint}
                      </span>
                    )}
                  </label>

                  {field.type === 'textarea' ? (
                    <textarea
                      id={`field-${field.key}`}
                      rows={3}
                      value={formValues[field.key] ?? ''}
                      onChange={(e) =>
                        setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      placeholder={field.placeholder}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DAE3] text-sm text-[#111827] placeholder:text-[#8A97A8] focus:border-[#1B4D47] focus:outline-none focus:ring-2 focus:ring-[#1B4D47]/15 resize-y"
                    />
                  ) : field.type === 'select' ? (
                    <select
                      id={`field-${field.key}`}
                      value={formValues[field.key] ?? ''}
                      onChange={(e) =>
                        setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-full h-11 px-3 rounded-lg border border-[#D4DAE3] bg-white text-sm text-[#111827] focus:border-[#1B4D47] focus:outline-none focus:ring-2 focus:ring-[#1B4D47]/15"
                    >
                      {(field.options ?? []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : field.type === 'color' ? (
                    <div className="flex items-center gap-3">
                      <input
                        id={`field-${field.key}`}
                        type="color"
                        value={formValues[field.key] || '#7B9E89'}
                        onChange={(e) =>
                          setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                        className="h-11 w-14 rounded-lg border border-[#D4DAE3] bg-white p-1 cursor-pointer"
                      />
                      <input
                        type="text"
                        aria-label={`${field.label} hex code`}
                        value={formValues[field.key] ?? ''}
                        onChange={(e) =>
                          setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                        placeholder="#7B9E89"
                        className="flex-1 h-11 px-3.5 rounded-lg border border-[#D4DAE3] font-mono text-sm text-[#111827] focus:border-[#1B4D47] focus:outline-none focus:ring-2 focus:ring-[#1B4D47]/15"
                      />
                    </div>
                  ) : (
                    <input
                      id={`field-${field.key}`}
                      type={field.type === 'date' ? 'date' : 'text'}
                      value={formValues[field.key] ?? ''}
                      onChange={(e) =>
                        setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      placeholder={field.placeholder}
                      className="w-full h-11 px-3.5 rounded-lg border border-[#D4DAE3] text-sm text-[#111827] placeholder:text-[#8A97A8] focus:border-[#1B4D47] focus:outline-none focus:ring-2 focus:ring-[#1B4D47]/15"
                    />
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Optional matching illustration toggle */}
          <div className="pt-4 border-t border-[#E3E6EC]">
            <label className="flex items-start gap-3 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeIllustration}
                onChange={(e) => setIncludeIllustration(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-[#CBD2DC] accent-[#1B4D47]"
              />
              <span className="space-y-0.5">
                <span className="block text-sm font-medium text-[#111827]">
                  Also generate a matching illustration
                </span>
                <span className="block text-xs text-[#667589] leading-relaxed">
                  Creates a coordinated editorial vector illustration saved to{' '}
                  <code className="font-mono">src/assets/images/</code> alongside your note.
                </span>
              </span>
            </label>
          </div>

          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating || !config.geminiConfigured}
            className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-lg bg-[#1B4D47] hover:bg-[#143A35] disabled:opacity-55 text-white text-sm font-medium transition-colors"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating preview...
              </>
            ) : (
              'Generate Preview'
            )}
          </button>
        </section>

        {/* Visual Preview column */}
        <section className="lg:col-span-7 space-y-6">
          {!preview ? (
            <div className="bg-white border border-dashed border-[#CFD6E0] rounded-xl p-10 text-center space-y-3">
              <div className="mx-auto w-11 h-11 rounded-lg bg-[#F1F3F6] text-[#667589] flex items-center justify-center">
                <ImageIcon className="w-5 h-5" aria-hidden="true" />
              </div>
              <h2 className="font-display text-base font-semibold text-[#111827]">
                Preview appears here
              </h2>
              <p className="text-sm text-[#526071] max-w-md mx-auto leading-relaxed">
                Complete the details on the left and click Generate Preview to review your fresh copy, contrast-verified palette, and exact file changes before publishing.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Rendered note preview card using generated palette */}
              <div
                className="rounded-xl border overflow-hidden"
                style={{
                  backgroundColor: preview.palette.paper,
                  borderColor: preview.palette.hairline,
                  color: preview.palette.ink,
                }}
              >
                <div className="p-6 sm:p-8 space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span style={{ color: preview.palette.mutedInk }}>
                      {mode} · {formValues.date || new Date().toISOString().slice(0, 10)}
                    </span>
                    <span style={{ color: preview.palette.accent }} className="font-medium">
                      WCAG AA {preview.palette.wcagAA ? 'Verified' : 'Checked'}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <h2
                      className="font-display text-2xl sm:text-3xl font-semibold tracking-tight leading-tight"
                      style={{ color: preview.palette.ink }}
                    >
                      {preview.headline}
                    </h2>
                    <p className="text-sm leading-relaxed" style={{ color: preview.palette.mutedInk }}>
                      {preview.subtitle}
                    </p>
                  </div>

                  {preview.illustrationDataUrl && (
                    <div
                      className="rounded-lg border overflow-hidden"
                      style={{
                        borderColor: preview.palette.hairline,
                        backgroundColor: preview.palette.blush,
                      }}
                    >
                      <img
                        src={preview.illustrationDataUrl}
                        alt={preview.illustrationAlt ?? 'Generated matching illustration'}
                        referrerPolicy="no-referrer"
                        className="w-full h-56 object-cover"
                      />
                    </div>
                  )}

                  <div
                    className="rounded-lg border p-5 sm:p-6 space-y-4"
                    style={{
                      backgroundColor: preview.palette.surface,
                      borderColor: preview.palette.hairline,
                    }}
                  >
                    <p
                      className="text-[15px] leading-[1.7] whitespace-pre-line"
                      style={{ color: preview.palette.ink }}
                    >
                      {preview.noteBody}
                    </p>
                    <p className="text-sm font-medium" style={{ color: preview.palette.accent }}>
                      {preview.signoff}
                    </p>
                  </div>
                </div>
              </div>

              {/* Harmonized color palette strip */}
              <div className="bg-white border border-[#E3E6EC] rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <h3 className="font-display text-sm font-semibold text-[#111827]">
                    Harmonized Palette
                  </h3>
                  <span className="text-xs text-[#667589]">
                    Contrast checked against paper &amp; surface
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-3">
                  {swatches.map((s) => (
                    <div key={s.label} className="space-y-1.5">
                      <div
                        className="h-12 w-full rounded-md border border-black/10"
                        style={{ backgroundColor: s.hex }}
                      />
                      <div>
                        <p className="text-[11px] font-medium text-[#111827] leading-tight">
                          {s.label}
                        </p>
                        <p className="font-mono text-[10px] text-[#667589] tabular-nums">
                          {s.hex}
                          {s.ratio ? ` · ${s.ratio}:1` : ''}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Plain-English summary + pending diffs + Publish */}
              <div className="bg-white border border-[#E3E6EC] rounded-xl p-5 space-y-4">
                <div className="space-y-1">
                  <h3 className="font-display text-sm font-semibold text-[#111827]">
                    What changed
                  </h3>
                  <p className="text-sm text-[#526071] leading-relaxed">{preview.summary}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#F1F3F6]">
                  <button
                    type="button"
                    onClick={() => setShowDiffs((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1B4D47] hover:underline"
                  >
                    {showDiffs ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    {showDiffs ? 'Hide' : 'Inspect'} {preview.changes.length} pending file{' '}
                    {preview.changes.length === 1 ? 'change' : 'changes'}
                  </button>

                  <button
                    type="button"
                    onClick={handlePublish}
                    disabled={publishing || !config.githubConfigured}
                    title={
                      config.githubConfigured
                        ? 'Commit all changes in one atomic commit to the live branch'
                        : 'Configure GitHub environment variables to publish'
                    }
                    className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-[#1B4D47] hover:bg-[#143A35] disabled:opacity-55 text-white text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    {publishing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Publishing...
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        Publish to Live Site
                      </>
                    )}
                  </button>
                </div>

                {showDiffs && (
                  <div className="pt-3 space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {preview.changes.map((c) => (
                        <button
                          key={c.path}
                          type="button"
                          onClick={() => setActiveDiffPath(c.path)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-md border transition-colors ${
                            activeDiff?.path === c.path
                              ? 'border-[#1B4D47] bg-[#EAF2F1] text-[#1B4D47]'
                              : 'border-[#E3E6EC] bg-white text-[#526071] hover:text-[#111827]'
                          }`}
                        >
                          {c.action === 'add' && <Check className="w-3 h-3" />}
                          {c.path}
                        </button>
                      ))}
                    </div>
                    {activeDiff && <DiffViewer change={activeDiff} maxHeightClass="max-h-[360px]" />}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function getFallbackModeSchema(mode: OccasionMode): StudioSchema {
  const today = new Date().toISOString().slice(0, 10);
  switch (mode) {
    case 'Daily Flirt':
      return {
        siteType: 'Daily Flirt',
        title: 'Daily Flirt Note',
        description: 'Quick personal note weaving in today’s outfit color and one noticed detail.',
        fields: [
          {
            key: 'outfitColor',
            label: 'Outfit color she wore today',
            type: 'text',
            placeholder: 'e.g. sage green, butter yellow, slate blue',
            required: true,
            targetHint: 'Palette & subtle compliment',
          },
          {
            key: 'detailNoticed',
            label: 'One small detail noticed',
            type: 'textarea',
            placeholder: 'e.g. the way she paused by the bookstore window humming',
            required: true,
            targetHint: 'Note centerpiece',
          },
          {
            key: 'tone',
            label: 'Tone',
            type: 'select',
            options: ['Playful', 'Poetic', 'Shy', 'Warm', 'Sweet'],
            defaultValue: 'Warm',
            required: true,
            targetHint: 'Writing voice',
          },
          {
            key: 'insideJoke',
            label: 'Optional inside joke',
            type: 'text',
            placeholder: 'e.g. the questionable iced matcha rating system',
            required: false,
            targetHint: 'Closing postscript',
          },
          { key: 'date', label: 'Date', type: 'date', defaultValue: today, required: true, targetHint: 'Date stamp' },
        ],
      };
    case 'Birthday':
      return {
        siteType: 'Birthday',
        title: 'Birthday Edition',
        description: 'Celebrate with a favorite memory, wishes, and a fresh festive palette.',
        fields: [
          { key: 'recipientName', label: 'Name', type: 'text', placeholder: 'Birthday person', required: true },
          { key: 'senderName', label: 'From', type: 'text', placeholder: 'Your name', required: false },
          { key: 'date', label: 'Birthday date', type: 'date', defaultValue: today, required: true },
          { key: 'memory', label: 'Memory or story', type: 'textarea', placeholder: 'Favorite shared moment...', required: true },
          { key: 'wishes', label: 'Wishes & promises', type: 'textarea', placeholder: 'What you wish for their next year...', required: true },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Heartfelt', 'Playful', 'Poetic', 'Warm', 'Celebratory'], defaultValue: 'Heartfelt', required: true },
        ],
      };
    case 'Apology':
      return {
        siteType: 'Apology',
        title: 'Sincere Apology Note',
        description: 'Quiet, honest words focused on listening and concrete next steps.',
        fields: [
          { key: 'recipientName', label: 'Name', type: 'text', placeholder: 'Their name', required: true },
          { key: 'date', label: 'Date', type: 'date', defaultValue: today, required: true },
          { key: 'whatHappened', label: 'What I want to own up to', type: 'textarea', placeholder: 'Be honest and specific...', required: true },
          { key: 'promises', label: 'How I will do better', type: 'textarea', placeholder: 'Clear commitments going forward...', required: true },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Sincere', 'Gentle', 'Reflective', 'Warm'], defaultValue: 'Sincere', required: true },
        ],
      };
    case 'Anniversary':
      return {
        siteType: 'Anniversary',
        title: 'Anniversary Keepsake',
        description: 'Reflect on a milestone together with stories and promises ahead.',
        fields: [
          { key: 'names', label: 'Names', type: 'text', placeholder: 'e.g. Elena & Sam', required: true },
          { key: 'milestone', label: 'Milestone', type: 'text', placeholder: 'e.g. Three years together', required: true },
          { key: 'date', label: 'Date', type: 'date', defaultValue: today, required: true },
          { key: 'memory', label: 'Defining memory', type: 'textarea', placeholder: 'A favorite chapter from your story...', required: true },
          { key: 'promises', label: 'Wishes & promises', type: 'textarea', placeholder: 'Adventures ahead...', required: false },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Poetic', 'Warm', 'Nostalgic', 'Playful'], defaultValue: 'Warm', required: true },
        ],
      };
    case 'New Year':
      return {
        siteType: 'New Year',
        title: 'New Year Letter',
        description: 'Look back with gratitude and step into the new year with clear hopes.',
        fields: [
          { key: 'recipientName', label: 'Who is this for?', type: 'text', placeholder: 'Name or everyone', required: true },
          { key: 'yearLabel', label: 'Year heading', type: 'text', placeholder: 'e.g. Hello 2027', required: true },
          { key: 'date', label: 'Date', type: 'date', defaultValue: today, required: true },
          { key: 'memory', label: 'Highlight of the past year', type: 'textarea', placeholder: 'What stood out most...', required: true },
          { key: 'wishes', label: 'Wishes & intentions', type: 'textarea', placeholder: 'Hopes for the coming year...', required: true },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Hopeful', 'Festive', 'Poetic', 'Warm'], defaultValue: 'Hopeful', required: true },
        ],
      };
    case 'Custom Event':
    default:
      return {
        siteType: 'Custom Event',
        title: 'Custom Event',
        description: 'Describe your event above and click Suggest Fields to tailor this form.',
        fields: [
          { key: 'eventTitle', label: 'Event title', type: 'text', placeholder: 'Event name', required: true },
          { key: 'date', label: 'Date', type: 'date', defaultValue: today, required: true },
          { key: 'details', label: 'Details & message', type: 'textarea', placeholder: 'Share the details...', required: true },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Warm', 'Playful', 'Poetic', 'Celebratory', 'Minimal'], defaultValue: 'Warm', required: true },
        ],
      };
  }
}
