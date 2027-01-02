import type { AIModelDefinition, SearchModeId, PlanTier } from '../types';

export const SEARCH_MODES: Array<{
  id: SearchModeId;
  label: string;
  shortLabel: string;
  description: string;
  placeholder: string;
  proOnly?: boolean;
}> = [
  {
    id: 'quick',
    label: 'Quick Search',
    shortLabel: 'Quick',
    description: 'Fast AI-powered answers grounded in real-time web results.',
    placeholder: 'What would you like to explore?',
  },
  {
    id: 'focus',
    label: 'Focus',
    shortLabel: 'Focus',
    description: 'Targeted search within a chosen topic domain.',
    placeholder: 'Narrow your exploration to a specific category...',
  },
  {
    id: 'research',
    label: 'Research Report',
    shortLabel: 'Research',
    description: 'Multi-source structured analysis with downloadable report view.',
    placeholder: 'Ask a complex research question to generate a structured report...',
  },
  {
    id: 'academic',
    label: 'Academic',
    shortLabel: 'Academic',
    description: 'Scholarly synthesis emphasizing peer-reviewed papers and studies.',
    placeholder: 'Search papers, methodologies, and scholarly evidence...',
  },
  {
    id: 'writing',
    label: 'Writing',
    shortLabel: 'Writing',
    description: 'Structured drafting, editing, and clear editorial synthesis.',
    placeholder: 'What would you like to draft, refine, or synthesize?',
  },
  {
    id: 'coding',
    label: 'Coding',
    shortLabel: 'Coding',
    description: 'Technical answers with verified docs and syntax-highlighted code.',
    placeholder: 'Ask about architecture, APIs, algorithms, or debugging...',
  },
];

export const AI_MODELS: AIModelDefinition[] = [
  {
    id: 'argus',
    label: 'ARGUS',
    provider: 'ollama',
    backendModel: 'qwen3.5:4b',
    description: 'Investigate documents, evidence, relationships and timelines.',
    tier: 'free',
  },
  {
    id: 'spectra',
    label: 'SPECTRA',
    provider: 'ollama',
    backendModel: 'qwen3.5:4b',
    description: 'Challenge findings, evaluate evidence and compare explanations.',
    tier: 'free',
  },
  {
    id: 'dual',
    label: 'Dual Intelligence',
    provider: 'ollama',
    backendModel: 'qwen3.5:4b',
    description: 'Independent ARGUS and SPECTRA analysis with a consolidated assessment.',
    tier: 'free',
  },
  {
    id: 'openex-core',
    label: 'Openex Core',
    provider: 'gemini',
    backendModel: 'gemini-helium',
    thinkingLevel: 'medium',
    description: 'Balanced speed and live web citation accuracy (Gemini Helium).',
    tier: 'free',
  },
  {
    id: 'openex-fast',
    label: 'Openex Fast',
    provider: 'gemini',
    backendModel: 'gemini-3.5-flash-lite',
    thinkingLevel: 'minimal',
    description: 'Low-latency answers for quick lookups and everyday discovery.',
    tier: 'free',
  },
  {
    id: 'openex-deep',
    label: 'Openex Deep',
    provider: 'gemini',
    backendModel: 'gemini-helium',
    thinkingLevel: 'high',
    description: 'Extended reasoning for multi-source research and complex analysis.',
    tier: 'pro',
  },
  {
    id: 'ollama-qwen',
    label: 'Ollama · sec-math-llm',
    provider: 'ollama',
    backendModel: 'sec-math-llm',
    description: 'Local Ollama server-side bridge (/api/chat proxy, configurable in Settings).',
    tier: 'free',
  },
  {
    id: 'gpt-4o',
    label: 'OpenAI GPT-4o',
    provider: 'openai',
    backendModel: 'gpt-4o',
    description: 'Modular OpenAI adapter (uses OPENAI_API_KEY when configured).',
    tier: 'pro',
  },
  {
    id: 'claude-sonnet',
    label: 'Claude Sonnet',
    provider: 'anthropic',
    backendModel: 'claude-3-7-sonnet-latest',
    description: 'Modular Anthropic adapter (uses ANTHROPIC_API_KEY when configured).',
    tier: 'pro',
  },
];

export const PLAN_CONFIG: Record<
  PlanTier,
  {
    name: string;
    priceMonthly: string;
    audience: string;
    dailySearchLimit: number;
    dailyResearchLimit: number;
    maxSpaces: number;
    maxFileSizeMb: number;
    features: string[];
  }
> = {
  free: {
    name: 'Openex Free',
    priceMonthly: '$0',
    audience: 'For curious explorers and everyday research',
    dailySearchLimit: 40,
    dailyResearchLimit: 5,
    maxSpaces: 3,
    maxFileSizeMb: 5,
    features: [
      'Real-time web search with inline numbered citations',
      'Openex Core and Openex Fast models',
      '40 searches & 5 research reports per day',
      'Up to 3 Spaces workspaces',
      'Local MySQL conversation history and email accounts',
    ],
  },
  pro: {
    name: 'Openex Pro',
    priceMonthly: '$19',
    audience: 'For researchers, engineers, and analytical teams',
    dailySearchLimit: 500,
    dailyResearchLimit: 100,
    maxSpaces: 50,
    maxFileSizeMb: 20,
    features: [
      'Extended reasoning with Openex Deep mode',
      'Modular OpenAI & Anthropic adapter support',
      '500 searches & 100 structured reports per day',
      'Up to 50 collaborative Spaces with reference documents',
      'Priority file and PDF document analysis',
    ],
  },
};

export const SUGGESTED_QUERIES: Record<
  SearchModeId,
  Array<{ title: string; prompt: string }>
> = {
  quick: [
    {
      title: 'Photonic computing advances',
      prompt: 'How are optical and photonic processors reducing energy consumption in modern AI data centers?',
    },
    {
      title: 'Solid-state battery timelines',
      prompt: 'What is the current commercial readiness of solid-state EV batteries across major manufacturers?',
    },
    {
      title: 'Global grid storage economics',
      prompt: 'Compare the cost and lifespan of lithium iron phosphate versus sodium-ion grid storage in 2026.',
    },
  ],
  focus: [
    {
      title: 'Semiconductor supply chains',
      prompt: 'Summarize the latest shifts in advanced semiconductor packaging and wafer capacity worldwide.',
    },
    {
      title: 'Biotech protein engineering',
      prompt: 'Which breakthroughs in computational protein design entered clinical trials recently?',
    },
    {
      title: 'Macroeconomic policy outlook',
      prompt: 'How are central banks balancing inflation persistence against industrial capital spending?',
    },
  ],
  research: [
    {
      title: 'UI principles and engagement',
      prompt: 'How do interface clarity, response latency, and personalization impact user retention in productivity software?',
    },
    {
      title: 'Nuclear microreactor viability',
      prompt: 'Assess the regulatory, economic, and thermal efficiency evidence for industrial nuclear microreactors.',
    },
    {
      title: 'Retrieval vs long context',
      prompt: 'Compare retrieval-augmented generation and ultra-long context windows for enterprise document accuracy.',
    },
  ],
  academic: [
    {
      title: 'Biodiversity and productivity',
      prompt: 'Find peer-reviewed studies clarifying the causal effect of biodiversity on grassland ecosystem productivity.',
    },
    {
      title: 'Sleep and memory consolidation',
      prompt: 'Summarize recent neuroimaging studies on slow-wave sleep and procedural memory consolidation.',
    },
    {
      title: 'Carbon capture sorbents',
      prompt: 'Review recent academic findings on metal-organic frameworks for direct air carbon capture.',
    },
  ],
  writing: [
    {
      title: 'Executive research brief',
      prompt: 'Draft a crisp 500-word executive brief explaining AI search citations to non-technical stakeholders.',
    },
    {
      title: 'Technical architecture memo',
      prompt: 'Write a clear RFC memo comparing event-driven streaming APIs with traditional polling.',
    },
    {
      title: 'Product launch narrative',
      prompt: 'Craft a restrained, editorial product announcement for a minimalist knowledge workspace.',
    },
  ],
  coding: [
    {
      title: 'TypeScript SSE streaming',
      prompt: 'Write a production-ready Express and React hook for consuming Server-Sent Events with abort cancellation.',
    },
    {
      title: 'Postgres indexing strategy',
      prompt: 'Explain when to choose GIN, GiST, or partial B-tree indexes for hybrid full-text and metadata queries.',
    },
    {
      title: 'Zero-layout-shift skeletons',
      prompt: 'Design an accessible React loading skeleton pattern with Tailwind v4 and reduced-motion support.',
    },
  ],
};
