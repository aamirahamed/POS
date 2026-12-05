// The story bank: STAR stories from Aamir's career, tagged by competency (docs/specs/BRAIN_GYM.md)

// Keep in sync with COMPETENCIES in supabase/functions/bg-stories/builder.ts
export const COMPETENCIES = [
    'Customer insight',
    'Data and metrics',
    'Experimentation',
    'Prioritisation and trade-offs',
    'Execution and delivery',
    'Influence without authority',
    'Conflict and disagreement',
    'Failure and learning',
    'Ambiguity',
    'Strategy and vision',
    'Leadership and ownership',
    'Technical and AI depth',
] as const;

export type StoryStrength = 'strong' | 'solid' | 'thin';

export interface StoryGap {
    id: string;
    question: string;
    why: string;
}

export interface BgStory {
    id: string;
    title: string;
    context: string | null;
    situation: string;
    task: string;
    action: string;
    result: string;
    competencies: string[];
    strength: StoryStrength;
    gaps: StoryGap[];
    answered: { question: string; answer: string; at: string }[];
    position: number;
}

export interface CompetencyCoverage {
    competency: string;
    stories: BgStory[];
    strong: number;
}

export const coverageOf = (stories: BgStory[]): CompetencyCoverage[] =>
    COMPETENCIES.map(competency => {
        const matching = stories.filter(s => s.competencies.includes(competency));
        return { competency, stories: matching, strong: matching.filter(s => s.strength === 'strong').length };
    });
