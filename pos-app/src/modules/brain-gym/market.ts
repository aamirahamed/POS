// The market analysis: PM requirements from real postings, with readiness (docs/specs/BRAIN_GYM.md)

export type Track = 'ba' | 'pm';
export type MarketLevel = 'apm' | 'pm' | 'senior' | 'adjacent' | 'ba' | 'senior_ba';
export type MarketGroup = 'big_tech' | 'scaleup' | 'enterprise' | 'other';
export type Readiness = 'ready' | 'partial' | 'gap';

export const LEVEL_LABEL: Record<MarketLevel, string> = { apm: 'APM', pm: 'PM', senior: 'Senior', adjacent: 'PO / Analyst', ba: 'BA', senior_ba: 'Senior BA' };

// Keep in sync with TRACK_LEVELS in supabase/functions/bg-market/analyse.ts
export const TRACK_INFO: Record<Track, { label: string; levels: MarketLevel[]; core: MarketLevel[]; senior: MarketLevel }> = {
    ba: { label: 'Senior BA', levels: ['ba', 'senior_ba'], core: ['ba', 'senior_ba'], senior: 'senior_ba' },
    pm: { label: 'PM', levels: ['apm', 'pm', 'senior', 'adjacent'], core: ['apm', 'pm'], senior: 'senior' },
};
export const GROUP_LABEL: Record<MarketGroup, string> = { big_tech: 'Big tech', scaleup: 'Scaleups', enterprise: 'Enterprise', other: 'Other' };

export interface MarketTotals {
    track?: Track;
    postings: number;
    by_level: Partial<Record<MarketLevel, number>>;
    by_group: Record<MarketGroup, number>;
    median_years?: Partial<Record<MarketLevel, number | null>>;
}

export interface MarketRequirement {
    track: Track;
    reqKey: string;
    name: string;
    category: string;
    kind: 'buildable' | 'fixed';
    stats: {
        core: number;
        core_must: number;
        by_level: Partial<Record<MarketLevel, number>>;
        by_group: Record<MarketGroup, number>;
        counts: { core: number; all: number };
    };
    examples: { text: string; company: string; title: string }[];
    readiness: Readiness | null;
    evidence: { type: 'story' | 'project' | 'experience' | 'practice'; ref: string; note: string }[];
    nextStep: string | null;
}

export interface MarketRun {
    id: string;
    status: 'collecting' | 'analysing' | 'synthesising' | 'done' | 'failed';
    stats: { found?: number; new?: number; rounds?: number; out_of_credits?: boolean; touched_at?: string; totals?: Partial<Record<Track, MarketTotals>> };
    insights: Partial<Record<Track, MarketInsights>> | null;
    error: string | null;
    startedAt: string;
    finishedAt: string | null;
}

// Keep in sync with STALLED_MS in supabase/functions/bg-market/index.ts
const STALLED_MS = 10 * 60_000;
export const isRunActive = (run: MarketRun | null) => !!run && run.status !== 'done' && run.status !== 'failed';
// An active run that has made no progress for a while: a stage died, and Refresh resumes it
export const isRunStalled = (run: MarketRun | null) =>
    isRunActive(run) && Date.now() - new Date(run!.stats.touched_at ?? run!.startedAt).getTime() > STALLED_MS;

export interface MarketInsights { headline: string; points: string[] }

export interface MarketPosting {
    id: string;
    track: Track;
    url: string;
    title: string;
    company: string | null;
    location: string | null;
    level: MarketLevel;
    companyGroup: MarketGroup;
    firstSeen: string;
    domain: string | null;
    aiRole: boolean;
}
