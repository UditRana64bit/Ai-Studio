export type OccasionMode =
  | 'Daily Flirt'
  | 'Birthday'
  | 'Apology'
  | 'Anniversary'
  | 'New Year'
  | 'Custom Event';

export type SchemaFieldType = 'text' | 'textarea' | 'select' | 'date' | 'color';

export interface StudioSchemaField {
  key: string;
  label: string;
  type: SchemaFieldType;
  placeholder?: string;
  options?: string[];
  required?: boolean;
  targetHint?: string;
  defaultValue?: string;
}

export interface StudioSchema {
  siteType: string;
  title: string;
  description?: string;
  updatedAt?: string;
  fields: StudioSchemaField[];
}

export interface FileChange {
  path: string;
  action: 'modify' | 'add' | 'delete';
  content: string;
  previousContent?: string;
  encoding?: 'utf-8' | 'base64';
  mimeType?: string;
  reason: string;
}

export interface PaletteSwatch {
  role: string;
  label: string;
  hex: string;
  contrastAgainstBg?: number;
  wcagPass?: boolean;
}

export interface GeneratedPalette {
  paper: string;
  surface: string;
  ink: string;
  mutedInk: string;
  accent: string;
  blush: string;
  hairline: string;
  inkContrast: number;
  mutedContrast: number;
  accentContrast: number;
  wcagAA: boolean;
}

export interface FormGenerateResult {
  summary: string;
  headline: string;
  subtitle: string;
  noteBody: string;
  signoff: string;
  palette: GeneratedPalette;
  illustrationPath?: string;
  illustrationDataUrl?: string;
  illustrationAlt?: string;
  changes: FileChange[];
  schemaUsed?: StudioSchema;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  changedFiles?: Array<{ path: string; action: 'modify' | 'add' | 'delete'; reason: string }>;
  schemaUpdated?: boolean;
}

export interface CommitEntry {
  sha: string;
  shortSha: string;
  message: string;
  authorName: string;
  date: string;
  htmlUrl: string;
}

export interface DeploymentStatus {
  configured: boolean;
  state?: 'READY' | 'BUILDING' | 'ERROR' | 'QUEUED' | 'CANCELED' | 'UNKNOWN';
  url?: string;
  createdAt?: string;
  commitSha?: string;
  commitMessage?: string;
  inspectorUrl?: string;
  error?: string;
}

export interface SessionInfo {
  authenticated: boolean;
  username?: string;
  configured: boolean;
  canBootstrap: boolean;
}

export interface StudioConfig {
  githubConfigured: boolean;
  geminiConfigured: boolean;
  vercelConfigured: boolean;
  owner: string;
  repo: string;
  branch: string;
  liveSiteUrl: string;
  imageMode: 'svg' | 'raster';
}

export interface RepoFileSummary {
  path: string;
  size: number;
  type: 'blob' | 'tree';
}
