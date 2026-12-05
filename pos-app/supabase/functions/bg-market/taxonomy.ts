// The fixed requirement list the Market Analyst maps every posting onto (PM and BA postings alike; a
// requirement no posting in a track asks for simply drops out of that track's matrix), so counts are comparable across
// postings and across months. Requirements that fit none land in 'other' and are clustered at synthesis.
// buildable: a skill or knowledge he can build or show within the 60 days.
// fixed: experience, background or credentials; prep is how to address it in an interview.

export interface Requirement { key: string; name: string; category: string; kind: 'buildable' | 'fixed' }

export const TAXONOMY: Requirement[] = [
  // Experience and background
  { key: 'pm_years', name: 'Years of product management experience', category: 'Experience', kind: 'fixed' },
  { key: 'b2b_saas', name: 'B2B or SaaS product experience', category: 'Experience', kind: 'fixed' },
  { key: 'consumer', name: 'Consumer (B2C) product experience', category: 'Experience', kind: 'fixed' },
  { key: 'fintech', name: 'Financial services or fintech experience', category: 'Experience', kind: 'fixed' },
  { key: 'marketplace', name: 'Marketplace or two-sided platform experience', category: 'Experience', kind: 'fixed' },
  { key: 'enterprise_regulated', name: 'Large enterprise or regulated industry experience', category: 'Experience', kind: 'fixed' },
  { key: 'startup', name: 'Startup or scale-up experience', category: 'Experience', kind: 'fixed' },
  { key: 'domain_other', name: 'Other specific industry experience', category: 'Experience', kind: 'fixed' },
  { key: 'degree', name: 'A degree (business, computing or related)', category: 'Experience', kind: 'fixed' },
  { key: 'technical_background', name: 'Technical or engineering background', category: 'Experience', kind: 'fixed' },
  { key: 'people_leadership', name: 'Managing or mentoring other PMs', category: 'Experience', kind: 'fixed' },
  { key: 'ba_years', name: 'Years of business analysis experience', category: 'Experience', kind: 'fixed' },
  { key: 'ba_certification', name: 'Business analysis certification (CBAP, CCBA, IIBA)', category: 'Experience', kind: 'fixed' },
  // Business analysis
  { key: 'elicitation', name: 'Requirements elicitation and workshops', category: 'Business analysis', kind: 'buildable' },
  { key: 'process_mapping', name: 'Process mapping and improvement (BPMN, as-is / to-be)', category: 'Business analysis', kind: 'buildable' },
  { key: 'ba_documentation', name: 'Business and functional specifications (BRDs, FRDs, use cases)', category: 'Business analysis', kind: 'buildable' },
  { key: 'uat', name: 'Testing support and UAT', category: 'Business analysis', kind: 'buildable' },
  { key: 'gap_analysis', name: 'Gap analysis and options assessment', category: 'Business analysis', kind: 'buildable' },
  { key: 'change_implementation', name: 'Change management and implementation', category: 'Business analysis', kind: 'buildable' },
  { key: 'systems_analysis', name: 'Systems and integration analysis (data flows, interfaces)', category: 'Business analysis', kind: 'buildable' },
  { key: 'data_modelling', name: 'Data mapping and modelling', category: 'Business analysis', kind: 'buildable' },
  // Product craft
  { key: 'discovery', name: 'Customer discovery and user research', category: 'Product craft', kind: 'buildable' },
  { key: 'product_sense', name: 'Problem framing and product sense', category: 'Product craft', kind: 'buildable' },
  { key: 'strategy', name: 'Product strategy and vision', category: 'Product craft', kind: 'buildable' },
  { key: 'prioritisation', name: 'Roadmapping and prioritisation', category: 'Product craft', kind: 'buildable' },
  { key: 'requirements', name: 'Writing requirements (PRDs, user stories, acceptance criteria)', category: 'Product craft', kind: 'buildable' },
  { key: 'customer_focus', name: 'Customer focus and empathy', category: 'Product craft', kind: 'buildable' },
  { key: 'design_collab', name: 'UX and design collaboration', category: 'Product craft', kind: 'buildable' },
  { key: 'market_analysis', name: 'Competitive and market analysis', category: 'Product craft', kind: 'buildable' },
  // Data and growth
  { key: 'metrics', name: 'Defining metrics and success measures', category: 'Data and growth', kind: 'buildable' },
  { key: 'data_analysis', name: 'Data analysis and insight', category: 'Data and growth', kind: 'buildable' },
  { key: 'sql', name: 'SQL', category: 'Data and growth', kind: 'buildable' },
  { key: 'experimentation', name: 'Experimentation and A/B testing', category: 'Data and growth', kind: 'buildable' },
  { key: 'growth', name: 'Growth, funnels and conversion', category: 'Data and growth', kind: 'buildable' },
  // Business
  { key: 'gtm', name: 'Go-to-market and launches', category: 'Business', kind: 'buildable' },
  { key: 'commercial', name: 'Commercial acumen and business cases', category: 'Business', kind: 'buildable' },
  { key: 'pricing', name: 'Pricing and monetisation', category: 'Business', kind: 'buildable' },
  { key: 'okrs', name: 'OKRs and goal setting', category: 'Business', kind: 'buildable' },
  // Delivery
  { key: 'agile', name: 'Agile delivery (Scrum, backlog, sprints)', category: 'Delivery', kind: 'buildable' },
  { key: 'tech_fluency', name: 'Technical fluency (APIs, architecture, systems)', category: 'Delivery', kind: 'buildable' },
  { key: 'platform_api', name: 'Platform or API products', category: 'Delivery', kind: 'buildable' },
  { key: 'security_compliance', name: 'Security, privacy or compliance knowledge', category: 'Delivery', kind: 'buildable' },
  // Working with people
  { key: 'stakeholders', name: 'Stakeholder management', category: 'Working with people', kind: 'buildable' },
  { key: 'influence', name: 'Cross-functional leadership and influence', category: 'Working with people', kind: 'buildable' },
  { key: 'communication', name: 'Communication and storytelling', category: 'Working with people', kind: 'buildable' },
  { key: 'ownership', name: 'Ownership and bias to action', category: 'Working with people', kind: 'buildable' },
  { key: 'ambiguity', name: 'Comfort with ambiguity and pace', category: 'Working with people', kind: 'buildable' },
  // AI
  { key: 'ai_products', name: 'Building AI or LLM-powered products', category: 'AI', kind: 'buildable' },
  { key: 'ai_evaluation', name: 'AI quality and evaluation', category: 'AI', kind: 'buildable' },
  { key: 'ml_fundamentals', name: 'Machine learning fundamentals', category: 'AI', kind: 'buildable' },
  { key: 'ai_tools', name: 'Using AI tools in product work (prototyping, agents)', category: 'AI', kind: 'buildable' },
  { key: 'responsible_ai', name: 'Responsible AI, safety and ethics', category: 'AI', kind: 'buildable' },
  // Tools
  { key: 'tools_delivery', name: 'Delivery tools (Jira, Confluence)', category: 'Tools', kind: 'buildable' },
  { key: 'tools_analytics', name: 'Product analytics tools (Amplitude, Mixpanel, Looker)', category: 'Tools', kind: 'buildable' },
  { key: 'tools_design', name: 'Design tools (Figma)', category: 'Tools', kind: 'buildable' },
  { key: 'tools_modelling', name: 'Modelling and reporting tools (Visio, Lucidchart, Power BI)', category: 'Tools', kind: 'buildable' },
];

export const TAXONOMY_KEYS = [...TAXONOMY.map(r => r.key), 'other'];
