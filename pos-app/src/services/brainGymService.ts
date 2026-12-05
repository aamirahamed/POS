import { supabase } from '@/lib/supabase';
import { BgDay, BgModule, BgProgram, DayKind, Track, TRACK_MODULES } from '@/modules/brain-gym/quest';
import { ModuleTemplate } from '@/modules/brain-gym/sampleContent';
import { HelperMode } from '@/modules/brain-gym/helperModes';
import { BgStory } from '@/modules/brain-gym/stories';
import { MarketPosting, MarketRequirement, MarketRun } from '@/modules/brain-gym/market';

export interface BgAttempt {
    id: string;
    moduleId: string;
    response: Record<string, unknown>;
    score: number | null;
    feedback: Record<string, unknown> | null;
    createdAt: string;
}

interface ModuleRow {
    id: string;
    day_id: string;
    module_key: BgModule['moduleKey'];
    position: number;
    title: string;
    minutes: number | null;
    content: Record<string, unknown> | null;
    completed_at: string | null;
}

interface DayRow {
    id: string;
    day_date: string;
    day_kind: DayKind;
    source: BgDay['source'];
    tracks: Track[] | null;
    bg_modules: ModuleRow[] | null;
}

interface AttemptRow {
    id: string;
    module_id: string;
    response: Record<string, unknown>;
    score: number | string | null;
    feedback: Record<string, unknown> | null;
    created_at: string;
}

const toModule = (row: ModuleRow): BgModule => ({
    id: row.id,
    dayId: row.day_id,
    moduleKey: row.module_key,
    position: row.position,
    title: row.title,
    minutes: row.minutes,
    content: row.content ?? {},
    completedAt: row.completed_at,
});

const toDay = (row: DayRow): BgDay => ({
    id: row.id,
    date: row.day_date,
    kind: row.day_kind,
    source: row.source,
    tracks: row.tracks ?? null,
    modules: (row.bg_modules ?? []).map(toModule).sort((a, b) => a.position - b.position),
});

const toAttempt = (row: AttemptRow): BgAttempt => ({
    id: row.id,
    moduleId: row.module_id,
    response: row.response,
    score: row.score === null ? null : Number(row.score),
    feedback: row.feedback,
    createdAt: row.created_at,
});

export const fetchProgram = async (userId: string): Promise<BgProgram | null> => {
    const { data, error } = await supabase.from('bg_programs').select('*').eq('user_id', userId).maybeSingle();
    if (error) throw new Error(`Failed to load Brain Gym program: ${error.message}`);
    if (!data) return null;
    return {
        startDate: data.start_date,
        lengthDays: data.length_days,
        timezone: data.timezone,
        freezesPerWeek: data.freezes_per_week,
    };
};

export const createProgram = async (userId: string, startDate: string): Promise<void> => {
    const { error } = await supabase.from('bg_programs').insert({ user_id: userId, start_date: startDate });
    if (error) throw new Error(`Failed to start the program: ${error.message}`);
};

// Removes the program and every day, module and attempt under it (used to restart after testing)
export const deleteProgram = async (userId: string): Promise<void> => {
    const { error: daysError } = await supabase.from('bg_days').delete().eq('user_id', userId);
    if (daysError) throw new Error(`Failed to clear days: ${daysError.message}`);
    const { error } = await supabase.from('bg_programs').delete().eq('user_id', userId);
    if (error) throw new Error(`Failed to delete program: ${error.message}`);
};

export const fetchDays = async (userId: string): Promise<BgDay[]> => {
    const { data, error } = await supabase
        .from('bg_days')
        .select('*, bg_modules(*)')
        .eq('user_id', userId)
        .order('day_date', { ascending: true });
    if (error) throw new Error(`Failed to load Brain Gym days: ${error.message}`);
    return (data ?? []).map(toDay);
};

export const createDay = async (userId: string, date: string, kind: DayKind, templates: ModuleTemplate[]): Promise<void> => {
    const { data: day, error } = await supabase
        .from('bg_days')
        .insert({ user_id: userId, day_date: date, day_kind: kind, source: 'sample' })
        .select('id')
        .single();
    if (error) {
        if (error.code === '23505') return; // another tab created it first
        throw new Error(`Failed to create today's session: ${error.message}`);
    }
    const rows = templates.map((t, i) => ({
        day_id: day.id,
        user_id: userId,
        module_key: t.moduleKey,
        position: i,
        title: t.title,
        minutes: t.minutes,
        content: t.content,
    }));
    const { error: modulesError } = await supabase.from('bg_modules').insert(rows);
    if (modulesError) throw new Error(`Failed to create today's modules: ${modulesError.message}`);
};

// Keeps the chosen interview tracks for the day and removes the other track's interview module
export const chooseTracks = async (dayId: string, tracks: Track[]): Promise<void> => {
    const drop = (['ba', 'pm'] as Track[]).filter(t => !tracks.includes(t)).flatMap(t => TRACK_MODULES[t]);
    if (drop.length) {
        const { error } = await supabase.from('bg_modules').delete().eq('day_id', dayId).in('module_key', drop).is('completed_at', null);
        if (error) throw new Error(`Failed to set today's tracks: ${error.message}`);
    }
    const { error } = await supabase.from('bg_days').update({ tracks }).eq('id', dayId);
    if (error) throw new Error(`Failed to set today's tracks: ${error.message}`);
};

export const fetchAttempts = async (userId: string): Promise<BgAttempt[]> => {
    const { data, error } = await supabase
        .from('bg_attempts')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: true });
    if (error) throw new Error(`Failed to load answers: ${error.message}`);
    return (data ?? []).map(toAttempt);
};

export const insertAttempt = async (
    userId: string,
    moduleId: string,
    response: Record<string, unknown>,
    score: number | null,
): Promise<BgAttempt> => {
    const { data, error } = await supabase
        .from('bg_attempts')
        .insert({ user_id: userId, module_id: moduleId, response, score })
        .select('*')
        .single();
    if (error) throw new Error(`Failed to save your answer: ${error.message}`);
    return toAttempt(data);
};

export const markModuleComplete = async (moduleId: string): Promise<string> => {
    const completedAt = new Date().toISOString();
    const { error } = await supabase
        .from('bg_modules')
        .update({ completed_at: completedAt })
        .eq('id', moduleId)
        .is('completed_at', null); // the first completion time is what counts for on-time
    if (error) throw new Error(`Failed to mark the module done: ${error.message}`);
    return completedAt;
};

// Calls an edge function, surfacing its own error message (e.g. "not configured yet") rather than a generic HTTP error
const invokeFunction = async <T>(name: string, body: Record<string, unknown>): Promise<T> => {
    const { data, error } = await supabase.functions.invoke(name, { body });
    if (error) {
        const context = (error as { context?: Response }).context;
        const errorBody = context && typeof context.json === 'function' ? await context.json().catch(() => null) : null;
        throw new Error(errorBody?.error ?? error.message);
    }
    return data as T;
};

// ── Thinking Coach ────────────────────────────────────────────────────────────

export type CoachMove =
    | 'question' | 'pointer' | 'method' | 'example' | 'feedback' | 'concept' | 'decline'
    | 'explain' | 'deeper' | 'connect' | 'further_reading' | 'check_understanding' | 'mirror';

export interface CoachMessage {
    id: string;
    role: 'user' | 'coach';
    text: string;
    move: CoachMove | null;
    level: number | null;
    mode: HelperMode | null;
    createdAt: string;
}

interface CoachMessageRow {
    id: string;
    role: 'user' | 'coach';
    text: string;
    move: CoachMove | null;
    level: number | null;
    mode: HelperMode | null;
    created_at: string;
}

export const fetchCoachMessages = async (moduleId: string): Promise<CoachMessage[]> => {
    const { data, error } = await supabase
        .from('bg_coach_messages')
        .select('id, role, text, move, level, mode, created_at')
        .eq('module_id', moduleId)
        .order('created_at', { ascending: true });
    if (error) throw new Error(`Failed to load the coach conversation: ${error.message}`);
    return (data as CoachMessageRow[] ?? []).map(r => ({
        id: r.id, role: r.role, text: r.text, move: r.move, level: r.level, mode: r.mode, createdAt: r.created_at,
    }));
};

export const askCoach = (
    moduleId: string,
    message: string,
    draft: string,
): Promise<{ reply: string; move: CoachMove | null; level: number | null; mode: HelperMode }> =>
    invokeFunction('bg-coach', { moduleId, message, draft });

// ── Session Builder ───────────────────────────────────────────────────────────

// Asks the Session Builder to write a day's session. It works in the background; poll fetchDays.
export const requestSessionBuild = async (date: 'today' | 'tomorrow' | string, force = false): Promise<void> => {
    await invokeFunction('bg-build-session', { date, force });
};

// ── Grader ────────────────────────────────────────────────────────────────────

// Keep in sync with GRADED_MODULES in supabase/functions/bg-grade/grader.ts
export const GRADED_MODULES = new Set(['think', 'interview_rep', 'ai_briefing', 'lesson', 'history', 'mock_interview', 'teardown', 'ba_rep', 'ba_mock']);

export const gradeAttempt = (attemptId: string): Promise<{ score: number; feedback: Record<string, unknown> }> =>
    invokeFunction('bg-grade', { attemptId });

// ── Story bank ────────────────────────────────────────────────────────────────

const STORY_COLUMNS = 'id, title, context, situation, task, action, result, competencies, strength, gaps, answered, position';

export const fetchStories = async (): Promise<BgStory[]> => {
    const { data, error } = await supabase.from('bg_stories').select(STORY_COLUMNS).order('position', { ascending: true });
    if (error) throw new Error(`Failed to load your stories: ${error.message}`);
    return (data ?? []) as BgStory[];
};

export type StoryEdit = Partial<Pick<BgStory, 'title' | 'context' | 'situation' | 'task' | 'action' | 'result' | 'competencies' | 'gaps'>>;

export const updateStory = async (id: string, edit: StoryEdit): Promise<BgStory> => {
    const { data, error } = await supabase.from('bg_stories')
        .update({ ...edit, updated_at: new Date().toISOString() })
        .eq('id', id).select(STORY_COLUMNS).single();
    if (error) throw new Error(`Failed to save the story: ${error.message}`);
    return data as BgStory;
};

export const deleteStory = async (id: string): Promise<void> => {
    const { error } = await supabase.from('bg_stories').delete().eq('id', id);
    if (error) throw new Error(`Failed to delete the story: ${error.message}`);
};

// The Story Builder writes a STAR story from rough notes
export const addStoryFromNotes = async (notes: string): Promise<BgStory> =>
    (await invokeFunction<{ story: BgStory }>('bg-stories', { action: 'add', notes })).story;

// The Story Builder folds an answer to a follow-up question into the story
export const answerStoryGap = async (storyId: string, gapId: string, answer: string): Promise<BgStory> =>
    (await invokeFunction<{ story: BgStory }>('bg-stories', { action: 'answer', storyId, gapId, answer })).story;

// ── Market analysis ───────────────────────────────────────────────────────────

interface MarketRunRow { id: string; status: MarketRun['status']; stats: MarketRun['stats'] | null; insights: MarketRun['insights']; error: string | null; started_at: string; finished_at: string | null }
const toRun = (r: MarketRunRow): MarketRun => ({ id: r.id, status: r.status, stats: r.stats ?? {}, insights: r.insights, error: r.error, startedAt: r.started_at, finishedAt: r.finished_at });

// The latest run (possibly in progress) and the latest finished one, whose totals and insights the matrix belongs to
export const fetchMarketRuns = async (): Promise<{ latest: MarketRun | null; lastDone: MarketRun | null }> => {
    const { data, error } = await supabase.from('bg_market_runs').select('id, status, stats, insights, error, started_at, finished_at')
        .order('started_at', { ascending: false }).limit(10);
    if (error) throw new Error(`Failed to load the market analysis: ${error.message}`);
    const runs = (data as MarketRunRow[] ?? []).map(toRun);
    return { latest: runs[0] ?? null, lastDone: runs.find(r => r.status === 'done') ?? null };
};

export const fetchMarketMatrix = async (): Promise<{ requirements: MarketRequirement[]; postings: MarketPosting[] }> => {
    const [reqs, posts] = await Promise.all([
        supabase.from('bg_requirements').select('track, req_key, name, category, kind, stats, examples, readiness, evidence, next_step'),
        supabase.from('bg_job_postings').select('id, url, title, track, company, location, level, company_group, first_seen, extracted')
            .eq('status', 'analysed').order('first_seen', { ascending: false }),
    ]);
    if (reqs.error) throw new Error(`Failed to load requirements: ${reqs.error.message}`);
    if (posts.error) throw new Error(`Failed to load postings: ${posts.error.message}`);
    return {
        requirements: (reqs.data ?? []).map(r => ({
            track: r.track, reqKey: r.req_key, name: r.name, category: r.category, kind: r.kind, stats: r.stats, examples: r.examples ?? [],
            readiness: r.readiness, evidence: r.evidence ?? [], nextStep: r.next_step,
        })).sort((a, b) => b.stats.core - a.stats.core || b.stats.counts.all - a.stats.counts.all),
        postings: (posts.data ?? []).map(p => ({
            id: p.id, url: p.url, title: p.title, track: p.track, company: p.company, location: p.location, level: p.level, companyGroup: p.company_group ?? 'other',
            firstSeen: p.first_seen, domain: p.extracted?.domain ?? null, aiRole: !!p.extracted?.ai_role,
        })),
    };
};

// Starts a market analysis run (it takes several minutes; poll fetchMarketRuns)
export const startMarketRun = (): Promise<{ status: string; runId: string }> => invokeFunction('bg-market', {});

// Rebuilds the matrix and readiness from the postings already collected (a minute or two)
export const rerateMarket = (): Promise<{ status: string; runId: string }> => invokeFunction('bg-market', { rerate: true });
