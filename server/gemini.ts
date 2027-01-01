import { GoogleGenAI } from '@google/genai';
import { getEnv, isGeminiConfigured } from './env.js';
import { verifyAndTunePalette } from './contrast.js';
import type {
  ChatMessage,
  FileChange,
  FormGenerateResult,
  OccasionMode,
  StudioSchema,
  StudioSchemaField,
} from '../src/types/studio';

const TEXT_MODEL = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

function getAiClient(): GoogleGenAI {
  if (!isGeminiConfigured()) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in your environment secrets to use AI features.'
    );
  }
  const key = getEnv().geminiApiKey;
  if (!cachedClient || cachedKey !== key) {
    cachedClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedKey = key;
  }
  return cachedClient;
}

function parseJsonSafe<T>(raw: string | undefined, context: string): T {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new Error(`Empty response from Gemini while ${context}.`);
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch (err) {
    throw new Error(
      `Could not parse Gemini response while ${context}: ${err instanceof Error ? err.message : 'invalid JSON'}`
    );
  }
}

/**
 * Strips scripts, event handlers, foreignObject, and external links from an SVG string
 * so generated illustrations are safe to commit and preview via data URLs.
 */
export function sanitizeSvg(rawSvg: string): string {
  let svg = rawSvg.trim();
  const start = svg.indexOf('<svg');
  const end = svg.lastIndexOf('</svg>');
  if (start === -1 || end === -1) {
    return '';
  }
  svg = svg.slice(start, end + 6);

  // Strip dangerous elements
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[^>]*\/?>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  // Strip inline event handlers (onClick, onload, etc.)
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip external/script href/xlink:href/src values (allow internal fragment #id only)
  svg = svg.replace(
    /\s+(?:xlink:)?href\s*=\s*(["'])(?!#)[^"']*\1/gi,
    ''
  );
  svg = svg.replace(/\s+src\s*=\s*(["'])[^"']*\1/gi, '');

  // Remove any javascript: or external url(...) inside style attributes
  svg = svg.replace(/url\(\s*['"]?(?!#)[^)]+\)/gi, 'none');

  if (!/xmlns\s*=/i.test(svg)) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox\s*=/i.test(svg)) {
    svg = svg.replace('<svg', '<svg viewBox="0 0 800 600"');
  }
  return svg;
}

export function getDefaultSchemaForMode(mode: OccasionMode): StudioSchema {
  switch (mode) {
    case 'Daily Flirt':
      return {
        siteType: 'Daily Flirt',
        title: 'Daily Flirt Note',
        description: 'Quick personal daily note tailored around what you noticed today.',
        fields: [
          {
            key: 'outfitColor',
            label: 'Outfit color she wore today',
            type: 'text',
            placeholder: 'e.g. sage green, cream knit, dusty rose',
            required: true,
            targetHint: 'Palette tint & subtle compliment reference',
          },
          {
            key: 'detailNoticed',
            label: 'One small detail noticed',
            type: 'textarea',
            placeholder: 'e.g. the way she tucked her hair back while laughing over coffee',
            required: true,
            targetHint: 'Main note body centerpiece',
          },
          {
            key: 'tone',
            label: 'Tone',
            type: 'select',
            options: ['Playful', 'Poetic', 'Shy', 'Warm', 'Sweet'],
            defaultValue: 'Warm',
            required: true,
            targetHint: 'Writing voice across headline and note',
          },
          {
            key: 'insideJoke',
            label: 'Optional inside joke',
            type: 'text',
            placeholder: 'e.g. our ongoing debate about the best croissant in town',
            required: false,
            targetHint: 'Postscript or closing line',
          },
          {
            key: 'date',
            label: 'Date',
            type: 'date',
            defaultValue: new Date().toISOString().slice(0, 10),
            required: true,
            targetHint: 'Issue / note date stamp',
          },
        ],
      };
    case 'Birthday':
      return {
        siteType: 'Birthday',
        title: 'Birthday Edition',
        description: 'A warm celebration page with memories, wishes, and custom palette.',
        fields: [
          { key: 'recipientName', label: 'Birthday name', type: 'text', placeholder: 'e.g. Maya', required: true, targetHint: 'Hero greeting' },
          { key: 'senderName', label: 'From', type: 'text', placeholder: 'Your name', required: false, targetHint: 'Letter sign-off' },
          { key: 'date', label: 'Birthday date', type: 'date', defaultValue: new Date().toISOString().slice(0, 10), required: true, targetHint: 'Date header' },
          { key: 'memory', label: 'Favorite memory or story', type: 'textarea', placeholder: 'Share a moment from the past year...', required: true, targetHint: 'Story section' },
          { key: 'wishes', label: 'Wishes & promises for the new year of life', type: 'textarea', placeholder: 'What you wish for them this year...', required: true, targetHint: 'Wishes section' },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Heartfelt', 'Playful', 'Poetic', 'Warm', 'Celebratory'], defaultValue: 'Heartfelt', required: true, targetHint: 'Voice & mood' },
        ],
      };
    case 'Apology':
      return {
        siteType: 'Apology',
        title: 'Sincere Apology Note',
        description: 'A calm, thoughtful, unhurried letter focused on listening and repair.',
        fields: [
          { key: 'recipientName', label: 'Name', type: 'text', placeholder: 'Their name', required: true, targetHint: 'Opening salutation' },
          { key: 'date', label: 'Date', type: 'date', defaultValue: new Date().toISOString().slice(0, 10), required: true, targetHint: 'Letter date' },
          { key: 'whatHappened', label: 'What I want to own up to', type: 'textarea', placeholder: 'Be specific and honest without excuses...', required: true, targetHint: 'Main letter body' },
          { key: 'promises', label: 'How I will do better', type: 'textarea', placeholder: 'Concrete promises moving forward...', required: true, targetHint: 'Commitments section' },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Sincere', 'Gentle', 'Reflective', 'Warm'], defaultValue: 'Sincere', required: true, targetHint: 'Voice' },
        ],
      };
    case 'Anniversary':
      return {
        siteType: 'Anniversary',
        title: 'Anniversary Keepsake',
        description: 'A milestone reflection celebrating your story together.',
        fields: [
          { key: 'names', label: 'Names / couple title', type: 'text', placeholder: 'e.g. Elena & Sam', required: true, targetHint: 'Hero title' },
          { key: 'milestone', label: 'Milestone', type: 'text', placeholder: 'e.g. Three years together', required: true, targetHint: 'Hero subtitle' },
          { key: 'date', label: 'Anniversary date', type: 'date', defaultValue: new Date().toISOString().slice(0, 10), required: true, targetHint: 'Date stamp' },
          { key: 'memory', label: 'Defining memory', type: 'textarea', placeholder: 'A story that captures the two of you...', required: true, targetHint: 'Main letter' },
          { key: 'promises', label: 'Promises for the year ahead', type: 'textarea', placeholder: 'Adventures and small promises...', required: false, targetHint: 'Future section' },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Poetic', 'Warm', 'Nostalgic', 'Playful'], defaultValue: 'Warm', required: true, targetHint: 'Voice' },
        ],
      };
    case 'New Year':
      return {
        siteType: 'New Year',
        title: 'New Year Letter',
        description: 'A reflective turn-of-the-year edition with gratitude and hopes.',
        fields: [
          { key: 'recipientName', label: 'Who is this for?', type: 'text', placeholder: 'Name or everyone', required: true, targetHint: 'Greeting' },
          { key: 'yearLabel', label: 'Year heading', type: 'text', placeholder: 'e.g. Hello 2027', required: true, targetHint: 'Hero headline' },
          { key: 'date', label: 'Date', type: 'date', defaultValue: new Date().toISOString().slice(0, 10), required: true, targetHint: 'Date stamp' },
          { key: 'memory', label: 'Favorite highlight from the past year', type: 'textarea', placeholder: 'What stood out most...', required: true, targetHint: 'Reflection section' },
          { key: 'wishes', label: 'Hopes & intentions for the new year', type: 'textarea', placeholder: 'Things to look forward to...', required: true, targetHint: 'Intentions section' },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Hopeful', 'Festive', 'Poetic', 'Warm'], defaultValue: 'Hopeful', required: true, targetHint: 'Voice' },
        ],
      };
    case 'Custom Event':
    default:
      return {
        siteType: 'Custom Event',
        title: 'Custom Event',
        description: 'Describe your event and let AI suggest tailored form fields.',
        fields: [
          { key: 'eventTitle', label: 'Event title', type: 'text', placeholder: 'e.g. Sunday Picnic Surprise', required: true, targetHint: 'Hero title' },
          { key: 'date', label: 'Date', type: 'date', defaultValue: new Date().toISOString().slice(0, 10), required: true, targetHint: 'Date stamp' },
          { key: 'details', label: 'Details & message', type: 'textarea', placeholder: 'Share what makes this occasion special...', required: true, targetHint: 'Main message' },
          { key: 'tone', label: 'Tone', type: 'select', options: ['Warm', 'Playful', 'Poetic', 'Celebratory', 'Minimal'], defaultValue: 'Warm', required: true, targetHint: 'Voice' },
        ],
      };
  }
}

export async function suggestCustomFields(eventDescription: string): Promise<{
  siteType: string;
  title: string;
  fields: StudioSchemaField[];
}> {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: TEXT_MODEL,
    system_instruction:
      'You design clean, minimal web form schemas for a personal publishing studio. Return 4 to 7 focused fields tailored to the user event description. Avoid redundant fields. Always use camelCase keys.',
    input: `Design a concise, heartfelt form schema for updating a personal website for this event:\n"${eventDescription.trim()}"`,
    store: false,
    generation_config: {
      thinking_level: 'minimal',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          siteType: { type: 'string' },
          title: { type: 'string' },
          fields: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                label: { type: 'string' },
                type: { type: 'string', enum: ['text', 'textarea', 'select', 'date', 'color'] },
                placeholder: { type: 'string' },
                options: { type: 'array', items: { type: 'string' } },
                required: { type: 'boolean' },
                targetHint: { type: 'string' },
              },
              required: ['key', 'label', 'type'],
            },
          },
        },
        required: ['siteType', 'title', 'fields'],
      },
    },
  });

  const parsed = parseJsonSafe<{
    siteType: string;
    title: string;
    fields: StudioSchemaField[];
  }>(interaction.output_text, 'suggesting custom fields');

  return {
    siteType: parsed.siteType || 'Custom Event',
    title: parsed.title || 'Custom Event',
    fields: (parsed.fields ?? []).slice(0, 8),
  };
}

export async function syncSchemaFromRepo(files: Record<string, string>): Promise<StudioSchema> {
  const ai = getAiClient();
  const contextParts = Object.entries(files)
    .map(([path, content]) => `--- ${path} ---\n${content.slice(0, 8000)}`)
    .join('\n\n');

  const interaction = await ai.interactions.create({
    model: TEXT_MODEL,
    system_instruction:
      'Inspect the provided React/Vite/Tailwind source files of a personal website and generate a `studio-schema.json` definition that lets the site owner quickly update its copy, dates, theme hints, and featured items using a simple form. Return 4 to 7 well-chosen fields whose keys clearly correspond to actual content in the repo.',
    input: `Analyze this target website repository and generate its matching studio-schema.json:\n\n${contextParts}`,
    store: false,
    generation_config: {
      thinking_level: 'minimal',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          siteType: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          fields: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                label: { type: 'string' },
                type: { type: 'string', enum: ['text', 'textarea', 'select', 'date', 'color'] },
                placeholder: { type: 'string' },
                options: { type: 'array', items: { type: 'string' } },
                required: { type: 'boolean' },
                targetHint: { type: 'string' },
                defaultValue: { type: 'string' },
              },
              required: ['key', 'label', 'type'],
            },
          },
        },
        required: ['siteType', 'title', 'fields'],
      },
    },
  });

  const parsed = parseJsonSafe<StudioSchema>(
    interaction.output_text,
    'syncing studio schema from repo'
  );
  return {
    siteType: parsed.siteType || 'Custom Site',
    title: parsed.title || 'Site Content Form',
    description: parsed.description || 'Synced automatically from your live repository.',
    updatedAt: new Date().toISOString(),
    fields: (parsed.fields ?? []).slice(0, 8),
  };
}

export async function generateDailyFormUpdate(params: {
  mode: OccasionMode;
  formData: Record<string, string>;
  customEventDescription?: string;
  includeIllustration: boolean;
  repoFiles: Record<string, string>;
  activeSchema?: StudioSchema;
}): Promise<FormGenerateResult> {
  const ai = getAiClient();

  const fileContext = [
    params.repoFiles['src/data/defaults.ts']
      ? `--- src/data/defaults.ts ---\n${params.repoFiles['src/data/defaults.ts'].slice(0, 10000)}`
      : '--- src/data/defaults.ts ---\n(File does not currently exist; create a clean typed defaults.ts export)',
    params.repoFiles['src/index.css']
      ? `--- src/index.css ---\n${params.repoFiles['src/index.css'].slice(0, 5000)}`
      : '--- src/index.css ---\n(@import "tailwindcss"; with clean CSS custom properties)',
    params.repoFiles['index.html']
      ? `--- index.html ---\n${params.repoFiles['index.html'].slice(0, 3500)}`
      : '--- index.html ---\n(Standard Vite React index.html)',
  ].join('\n\n');

  const prompt = `You are updating a personal React 19 + Vite 8 + Tailwind CSS v4 TypeScript website.

Occasion / mode: ${params.mode}
${params.customEventDescription ? `Custom event description: ${params.customEventDescription}\n` : ''}
Form details provided by the author:
${JSON.stringify(params.formData, null, 2)}

Current repository files:
${fileContext}

Tasks:
1. Write fresh, natural, heartfelt copy weaving in every provided detail subtly (never robotic or cheesy). For example, if an outfit color is given (like "sage green"), weave it organically into the note and harmonize the palette around it.
2. Design a harmonized 7-color palette (paper, surface, ink, mutedInk, accent, blush, hairline) in hex format (#RRGGBB) with strong readability and WCAG AA contrast (dark readable ink on light paper, or light readable ink on dark paper).
3. Produce the COMPLETE updated contents of:
   - \`src/data/defaults.ts\` (preserving existing exported TypeScript types, symbol names, and structure whenever the current file is provided!)
   - \`src/index.css\` (preserving existing imports/directives and updating CSS custom properties / \`@theme\` color tokens to the new palette)
   - \`index.html\` (updating \`<title>\`, meta description, og:title, og:description)
4. Provide a plain-English summary of what changed.
${
  params.includeIllustration
    ? '5. Provide a compact, artful minimalist SVG illustration (`illustrationSvg`, viewBox="0 0 800 600", under 1500 chars) harmonized with the generated palette colors (paper, blush, accent, ink). Use ONLY safe SVG geometry (`<rect>`, `<circle>`, `<ellipse>`, `<path>`, `<line>`, `<g>`, `<defs>`, `<linearGradient>`, `<radialGradient>`). NO `<script>`, NO `<text>` clutter, NO external URLs, NO event handlers.'
    : ''
}`;

  const schemaProps: Record<string, unknown> = {
    summary: { type: 'string' },
    headline: { type: 'string' },
    subtitle: { type: 'string' },
    noteBody: { type: 'string' },
    signoff: { type: 'string' },
    palette: {
      type: 'object',
      properties: {
        paper: { type: 'string' },
        surface: { type: 'string' },
        ink: { type: 'string' },
        mutedInk: { type: 'string' },
        accent: { type: 'string' },
        blush: { type: 'string' },
        hairline: { type: 'string' },
      },
      required: ['paper', 'surface', 'ink', 'mutedInk', 'accent', 'blush', 'hairline'],
    },
    defaultsTs: { type: 'string', description: 'Complete updated src/data/defaults.ts content' },
    indexCss: { type: 'string', description: 'Complete updated src/index.css content' },
    indexHtml: { type: 'string', description: 'Complete updated index.html content' },
  };
  const required = [
    'summary',
    'headline',
    'subtitle',
    'noteBody',
    'signoff',
    'palette',
    'defaultsTs',
    'indexCss',
    'indexHtml',
  ];
  if (params.includeIllustration) {
    schemaProps.illustrationSvg = { type: 'string' };
    schemaProps.illustrationAlt = { type: 'string' };
    schemaProps.illustrationSlug = { type: 'string' };
  }

  const interaction = await ai.interactions.create({
    model: TEXT_MODEL,
    system_instruction:
      'You are an editorial writer and senior frontend engineer updating a personal static site hosted on GitHub + Vercel. Always preserve TypeScript export names and module contracts from the existing files so the target build passes cleanly. Output strict valid JSON matching the schema.',
    input: prompt,
    store: false,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: schemaProps,
        required,
      },
    },
  });

  const parsed = parseJsonSafe<{
    summary: string;
    headline: string;
    subtitle: string;
    noteBody: string;
    signoff: string;
    palette: {
      paper: string;
      surface: string;
      ink: string;
      mutedInk: string;
      accent: string;
      blush: string;
      hairline: string;
    };
    defaultsTs: string;
    indexCss: string;
    indexHtml: string;
    illustrationSvg?: string;
    illustrationAlt?: string;
    illustrationSlug?: string;
  }>(interaction.output_text, 'generating daily preview');

  const palette = verifyAndTunePalette(parsed.palette ?? {});

  const changes: FileChange[] = [
    {
      path: 'src/data/defaults.ts',
      action: params.repoFiles['src/data/defaults.ts'] ? 'modify' : 'add',
      content: parsed.defaultsTs,
      previousContent: params.repoFiles['src/data/defaults.ts'] ?? '',
      encoding: 'utf-8',
      reason: `Updated ${params.mode} copy and details`,
    },
    {
      path: 'src/index.css',
      action: params.repoFiles['src/index.css'] ? 'modify' : 'add',
      content: parsed.indexCss,
      previousContent: params.repoFiles['src/index.css'] ?? '',
      encoding: 'utf-8',
      reason: 'Harmonized color palette tokens',
    },
    {
      path: 'index.html',
      action: params.repoFiles['index.html'] ? 'modify' : 'add',
      content: parsed.indexHtml,
      previousContent: params.repoFiles['index.html'] ?? '',
      encoding: 'utf-8',
      reason: 'Updated page title and social metadata',
    },
  ];

  let illustrationPath: string | undefined;
  let illustrationDataUrl: string | undefined;
  let illustrationAlt: string | undefined;

  if (params.includeIllustration && parsed.illustrationSvg) {
    const safeSvg = sanitizeSvg(parsed.illustrationSvg);
    if (safeSvg) {
      const slugBase = (parsed.illustrationSlug || params.mode)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32) || 'daily-note';
      const dateStamp = (params.formData.date || new Date().toISOString().slice(0, 10)).replace(
        /[^0-9-]/g,
        ''
      );
      illustrationPath = `src/assets/images/${slugBase}-${dateStamp}.svg`;
      illustrationDataUrl = `data:image/svg+xml;base64,${Buffer.from(safeSvg, 'utf8').toString('base64')}`;
      illustrationAlt = parsed.illustrationAlt || `Coordinated illustration for ${params.mode}`;
      changes.push({
        path: illustrationPath,
        action: 'add',
        content: safeSvg,
        previousContent: '',
        encoding: 'utf-8',
        mimeType: 'image/svg+xml',
        reason: `Added matching ${params.mode} illustration`,
      });
    }
  }

  return {
    summary: parsed.summary,
    headline: parsed.headline,
    subtitle: parsed.subtitle,
    noteBody: parsed.noteBody,
    signoff: parsed.signoff,
    palette,
    illustrationPath,
    illustrationDataUrl,
    illustrationAlt,
    changes,
    schemaUsed: params.activeSchema,
  };
}

export async function runStudioChat(params: {
  instruction: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  repoTreePaths: string[];
  repoFiles: Record<string, string>;
  stagedDraft: FileChange[];
}): Promise<{
  reply: string;
  edits: FileChange[];
  updatedSchema?: StudioSchema;
}> {
  const ai = getAiClient();

  const fileSnapshot = Object.entries(params.repoFiles)
    .slice(0, 12)
    .map(([path, content]) => `--- ${path} ---\n${content.slice(0, 9000)}`)
    .join('\n\n');

  const stagedSummary =
    params.stagedDraft.length > 0
      ? params.stagedDraft
          .map((c) => `- ${c.action.toUpperCase()} ${c.path}: ${c.reason}`)
          .join('\n')
      : '(No staged changes yet)';

  const historyText = params.history
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'USER' : 'ASSISTANT'}: ${m.content}`)
    .join('\n\n');

  const prompt = `Repository file tree:
${params.repoTreePaths.slice(0, 120).join('\n')}

Currently loaded source files:
${fileSnapshot}

Currently staged uncommitted draft:
${stagedSummary}

Recent conversation:
${historyText || '(Start of session)'}

Current user instruction:
${params.instruction}

Rules:
- Return complete, ready-to-commit file contents for every modified or added file (never partial snippets or "... rest unchanged ...").
- Keep the project compiling cleanly as a React 19 + Vite 8 + Tailwind CSS v4 TypeScript SPA.
- Whenever your edits transform the website's event, theme, purpose, or editable fields (for example changing from Daily Flirt to Birthday or New Year Countdown), ALWAYS include an updated \`studio-schema.json\` file edit AND populate \`updatedSchema\` so the Adaptive Daily Form automatically adapts to match the new website!
- Never touch \`.env\`, \`.git\`, \`node_modules\`, or \`package-lock.json\`.
- Write a concise, helpful assistant reply explaining what changed and why.`;

  const interaction = await ai.interactions.create({
    model: TEXT_MODEL,
    system_instruction:
      'You are an expert full-stack frontend engineer inside Private Site Studio. You edit a target GitHub + Vercel React 19 + Vite 8 + Tailwind CSS v4 SPA safely in atomic multi-file commits. Always output strict valid JSON.',
    input: prompt,
    store: false,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          reply: { type: 'string' },
          edits: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                action: { type: 'string', enum: ['modify', 'add', 'delete'] },
                content: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['path', 'action', 'content', 'reason'],
            },
          },
          updatedSchema: {
            type: 'object',
            properties: {
              siteType: { type: 'string' },
              title: { type: 'string' },
              description: { type: 'string' },
              fields: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    key: { type: 'string' },
                    label: { type: 'string' },
                    type: { type: 'string', enum: ['text', 'textarea', 'select', 'date', 'color'] },
                    placeholder: { type: 'string' },
                    options: { type: 'array', items: { type: 'string' } },
                    required: { type: 'boolean' },
                    targetHint: { type: 'string' },
                  },
                  required: ['key', 'label', 'type'],
                },
              },
            },
            required: ['siteType', 'title', 'fields'],
          },
        },
        required: ['reply', 'edits'],
      },
    },
  });

  const parsed = parseJsonSafe<{
    reply: string;
    edits: Array<{
      path: string;
      action: 'modify' | 'add' | 'delete';
      content: string;
      reason: string;
    }>;
    updatedSchema?: StudioSchema;
  }>(interaction.output_text, 'processing studio chat edit');

  const edits: FileChange[] = (parsed.edits ?? []).map((e) => ({
    path: e.path.replace(/^\/+/, '').trim(),
    action: e.action,
    content: e.action === 'delete' ? '' : e.content,
    previousContent: params.repoFiles[e.path.replace(/^\/+/, '').trim()] ?? '',
    encoding: 'utf-8',
    reason: e.reason || 'Updated by AI Studio',
  }));

  // Ensure studio-schema.json is included if Gemini returned updatedSchema without adding it to edits
  if (parsed.updatedSchema) {
    const schemaWithTimestamp: StudioSchema = {
      ...parsed.updatedSchema,
      updatedAt: new Date().toISOString(),
    };
    const hasSchemaEdit = edits.some((e) => e.path === 'studio-schema.json');
    if (!hasSchemaEdit) {
      edits.push({
        path: 'studio-schema.json',
        action: params.repoFiles['studio-schema.json'] ? 'modify' : 'add',
        content: JSON.stringify(schemaWithTimestamp, null, 2),
        previousContent: params.repoFiles['studio-schema.json'] ?? '',
        encoding: 'utf-8',
        reason: `Synced Adaptive Daily Form schema for ${schemaWithTimestamp.siteType}`,
      });
    }
    return {
      reply: parsed.reply,
      edits,
      updatedSchema: schemaWithTimestamp,
    };
  }

  // Also check if Gemini included studio-schema.json directly in edits
  const directSchemaEdit = edits.find(
    (e) => e.path === 'studio-schema.json' && e.action !== 'delete'
  );
  let extractedSchema: StudioSchema | undefined;
  if (directSchemaEdit) {
    try {
      extractedSchema = JSON.parse(directSchemaEdit.content) as StudioSchema;
    } catch {
      extractedSchema = undefined;
    }
  }

  return {
    reply: parsed.reply,
    edits,
    updatedSchema: extractedSchema,
  };
}
