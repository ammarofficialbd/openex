export type SearchModeId =
  | 'quick'
  | 'focus'
  | 'research'
  | 'academic'
  | 'writing'
  | 'coding';

export type FocusCategory = 'all' | 'web' | 'science' | 'tech' | 'business' | 'news' | 'legal';

export type PlanTier = 'free' | 'pro';

export type ThemeMode = 'light' | 'dark' | 'system';

export type NavSection =
  | 'home'
  | 'discover'
  | 'spaces'
  | 'library'
  | 'history'
  | 'bangladesh'
  | 'owner'
  | 'settings'
  | 'profile';

export interface SourceItem {
  id: string;
  title: string;
  url: string;
  domain: string;
  snippet?: string;
}

export interface AttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'text' | 'image' | 'pdf' | 'binary';
  content: string; // plain text excerpt or base64 data (without data: prefix)
  previewUrl?: string;
  localOnly?: boolean;
}

export interface MessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode: SearchModeId;
  model: string;
  sources: SourceItem[];
  followUps: string[];
  attachments?: Array<{ id: string; name: string; mimeType: string; sizeBytes: number }>;
  feedback: 'none' | 'up' | 'down';
  createdAt: string;
  isStreaming?: boolean;
  searchQueries?: string[];
  intelligenceStage?: string;
  intelligenceProgress?: import("../intelligence/ox-core").Progress;
  reportData?: ResearchReportData | null;
  error?: string;
}

export interface ResearchReportSection {
  id: string;
  title: string;
  content: string;
}

export interface ResearchReportData {
  title: string;
  date: string;
  question: string;
  abstract: string;
  sections: ResearchReportSection[];
  references: Array<{ index: number; title: string; url: string; domain: string }>;
}

export interface ConversationItem {
  id: string;
  title: string;
  mode: SearchModeId;
  model: string;
  localOnly?: boolean;
  jurisdiction?: 'Bangladesh';
  bdKind?: 'investigation' | 'study';
  spaceId: string;
  pinned: boolean;
  bookmarked: boolean;
  messages: MessageItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SpaceDocumentItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  excerpt: string;
  createdAt: string;
}

export interface SpaceItem {
  id: string;
  name: string;
  description: string;
  instructions: string;
  shared: boolean;
  documents: SpaceDocumentItem[];
  createdAt: string;
  updatedAt: string;
}

export interface LibraryBookmarkItem {
  id: string;
  kind: 'conversation' | 'article';
  refId: string;
  title: string;
  summary: string;
  category: string;
  createdAt: string;
}

export interface UserPreferences {
  theme: ThemeMode;
  defaultMode: SearchModeId;
  defaultModel: string;
  plan: PlanTier;
}

export interface AIModelDefinition {
  id: string;
  label: string;
  provider: 'gemini' | 'openai' | 'anthropic' | 'ollama';
  backendModel: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  description: string;
  tier: PlanTier;
}

export interface DiscoverArticle {
  id: string;
  category: 'AI & Innovation' | 'Technology' | 'Science' | 'Business' | 'World';
  title: string;
  summary: string;
  source: string;
  publishedAt: string;
  readTime: string;
  image?: string;
  explorePrompt: string;
  featured?: boolean;
}
