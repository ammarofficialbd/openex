import type { DiscoverArticle } from '../types';

export const DISCOVER_CATEGORIES = [
  'For You',
  'AI & Innovation',
  'Technology',
  'Science',
  'Business',
  'World',
] as const;

export const TRENDING_TOPICS = [
  'Optical AI interconnects',
  'Solid-state batteries',
  'Small modular reactors',
  'Direct air capture',
  'Computational biology',
  'Local-first software',
];

export const DISCOVER_ARTICLES: DiscoverArticle[] = [
  {
    id: 'photonic-ai-compute',
    category: 'AI & Innovation',
    title: 'Inside the race to replace copper interconnects with silicon photonics',
    summary:
      'Optical wave-guides are moving directly onto package substrates to cut heat dissipation and unlock bandwidth for next-generation inference clusters.',
    source: 'Openex Tech Desk',
    publishedAt: '2 hours ago',
    readTime: '6 min read',
    image: '/src/assets/images/discover_ai_compute_1798534729841.jpg',
    explorePrompt:
      'Explain the current state of silicon photonics and optical interconnects for AI data centers, citing recent breakthroughs and manufacturing bottlenecks.',
    featured: true,
  },
  {
    id: 'quantum-optics-materials',
    category: 'Science',
    title: 'Coherent diamond sensors reach room-temperature precision on optical benches',
    summary:
      'Nitrogen-vacancy defect arrays are shifting from cryogenic physics labs into compact magnetometers for materials characterization and medical imaging.',
    source: 'Science Synthesis',
    publishedAt: '5 hours ago',
    readTime: '5 min read',
    image: '/src/assets/images/discover_quantum_materials_1798534733180.jpg',
    explorePrompt:
      'What are the latest real-world applications and limitations of room-temperature diamond nitrogen-vacancy quantum sensors?',
  },
  {
    id: 'nordic-grid-storage',
    category: 'World',
    title: 'Multi-day iron and sodium storage sites begin reshaping regional energy grids',
    summary:
      'Utilities across northern latitudes are pairing wide-area solar arrays with modular battery banks engineered for cold-weather dispatch stability.',
    source: 'Global Energy Review',
    publishedAt: '8 hours ago',
    readTime: '4 min read',
    image: '/src/assets/images/discover_clean_energy_1798534732388.jpg',
    explorePrompt:
      'Compare iron-air, sodium-ion, and lithium iron phosphate grid-scale battery deployments globally and their cold-weather performance.',
  },
  {
    id: 'microfluidic-protein-labs',
    category: 'Science',
    title: 'Automated microfluidic chips compress therapeutic screening cycles to days',
    summary:
      'Combining closed-loop robotics with generative molecular models allows wet labs to validate binding affinity across thousands of candidates per afternoon.',
    source: 'Biotech Brief',
    publishedAt: '11 hours ago',
    readTime: '5 min read',
    image: '/src/assets/images/discover_biotech_lab_1798534733791.jpg',
    explorePrompt:
      'How are automated microfluidic platforms accelerating AI-designed drug discovery and wet-lab validation?',
  },
  {
    id: 'industrial-capex-markets',
    category: 'Business',
    title: 'Capital expenditure shifts from software seats to power and grid infrastructure',
    summary:
      'Institutional analysts note a multi-year reallocation of technology budgets toward electrical generation, cooling engineering, and specialized silicon.',
    source: 'Market Perspective',
    publishedAt: '1 day ago',
    readTime: '4 min read',
    image: '/src/assets/images/discover_global_markets_1798534734149.jpg',
    explorePrompt:
      'Analyze the economic shift in technology capital expenditure toward energy infrastructure, substations, and AI compute hardware.',
  },
  {
    id: 'local-first-sync',
    category: 'Technology',
    title: 'Why local-first sync engines are returning to modern knowledge tools',
    summary:
      'Instantaneous client interactions paired with conflict-free cloud replication eliminate spinner latency for research writers and engineering teams.',
    source: 'Systems Quarterly',
    publishedAt: '1 day ago',
    readTime: '6 min read',
    explorePrompt:
      'Compare CRDT-based local-first sync engines with traditional client-server REST architectures for collaborative web applications.',
  },
  {
    id: 'citation-verification-evals',
    category: 'AI & Innovation',
    title: 'Measuring faithfulness in grounded answer engines with atomic claim checks',
    summary:
      'New evaluation benchmarks decompose generated prose into verifiable propositions checked directly against retrieved primary source spans.',
    source: 'Research Notes',
    publishedAt: '2 days ago',
    readTime: '7 min read',
    explorePrompt:
      'What methodologies and benchmarks are used to evaluate citation accuracy and faithfulness in RAG and AI answer engines?',
  },
  {
    id: 'desalination-membranes',
    category: 'World',
    title: 'Low-pressure reverse osmosis membranes lower coastal desalination energy loads',
    summary:
      'Graphene-oxide and biomimetic polymer films reduce pump pressure requirements while extending membrane antifouling maintenance intervals.',
    source: 'Infrastructure Journal',
    publishedAt: '2 days ago',
    readTime: '5 min read',
    explorePrompt:
      'Summarize recent engineering improvements in energy-efficient desalination membranes and brine management.',
  },
];
