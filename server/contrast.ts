import type { GeneratedPalette } from '../src/types/studio';

interface RGB {
  r: number;
  g: number;
  b: number;
}

const HEX_PATTERN = /^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

export function normalizeHex(input: string, fallback = '#1B4D47'): string {
  const trimmed = (input ?? '').trim();
  const match = HEX_PATTERN.exec(trimmed);
  if (!match) return fallback;
  const raw = match[1];
  if (raw.length === 3) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase();
  }
  return `#${raw}`.toUpperCase();
}

function hexToRgb(hex: string): RGB {
  const normalized = normalizeHex(hex).slice(1);
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: RGB): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function channelToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return (
    0.2126 * channelToLinear(r) +
    0.7152 * channelToLinear(g) +
    0.0722 * channelToLinear(b)
  );
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

function mixRgb(a: RGB, b: RGB, weightB: number): RGB {
  return {
    r: a.r * (1 - weightB) + b.r * weightB,
    g: a.g * (1 - weightB) + b.g * weightB,
    b: a.b * (1 - weightB) + b.b * weightB,
  };
}

/**
 * Ensures foreground meets at least `minRatio` contrast against background
 * by gently shifting luminance toward black or white depending on background brightness.
 */
export function ensureContrast(
  fgHex: string,
  bgHex: string,
  minRatio = 4.5
): string {
  const bg = normalizeHex(bgHex, '#FFFFFF');
  let fg = normalizeHex(fgHex, '#111827');
  if (contrastRatio(fg, bg) >= minRatio) return fg;

  const bgIsDark = relativeLuminance(bg) < 0.35;
  const target: RGB = bgIsDark ? { r: 248, g: 250, b: 252 } : { r: 17, g: 24, b: 39 };
  const base = hexToRgb(fg);

  for (let step = 1; step <= 20; step++) {
    const candidate = rgbToHex(mixRgb(base, target, step / 20));
    if (contrastRatio(candidate, bg) >= minRatio) {
      return candidate;
    }
  }
  return bgIsDark ? '#F8FAFC' : '#111827';
}

export function verifyAndTunePalette(raw: {
  paper?: string;
  surface?: string;
  ink?: string;
  mutedInk?: string;
  accent?: string;
  blush?: string;
  hairline?: string;
}): GeneratedPalette {
  const paper = normalizeHex(raw.paper ?? '', '#F6F7F4');
  const surface = normalizeHex(raw.surface ?? '', '#FFFFFF');
  const blush = normalizeHex(raw.blush ?? '', '#EBF1EC');
  const hairline = normalizeHex(raw.hairline ?? '', '#DDE2DC');

  const ink = ensureContrast(raw.ink ?? '#18221D', paper, 7.0);
  const mutedInk = ensureContrast(raw.mutedInk ?? '#4A5952', paper, 4.6);
  const accent = ensureContrast(raw.accent ?? '#2E5E4E', surface, 4.5);

  const inkContrast = Math.min(contrastRatio(ink, paper), contrastRatio(ink, surface));
  const mutedContrast = Math.min(
    contrastRatio(mutedInk, paper),
    contrastRatio(mutedInk, surface)
  );
  const accentContrast = contrastRatio(accent, surface);

  return {
    paper,
    surface,
    ink,
    mutedInk,
    accent,
    blush,
    hairline,
    inkContrast,
    mutedContrast,
    accentContrast,
    wcagAA: inkContrast >= 4.5 && mutedContrast >= 4.5 && accentContrast >= 4.5,
  };
}
