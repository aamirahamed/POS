// Supabase Edge Function: bg-market
// The Market Analyst. Builds a requirements matrix for each track (Senior BA and PM) from real postings
// and rates Aamir's readiness against each.
// A run is too long for one call, so it goes in stages, each call starting the next:
//   discover   - web search for company job boards with BA or PM postings in Melbourne, Sydney or remote
//   collect    - read every board (discovered + curated) and postings saved with the extension
//   analyse    - fetch and extract a batch of new postings; repeats until none are left
//   synthesise - build each track's matrix from recent analysed postings
//   rate       - rate readiness against one track's matrix, then the next (separate, so a slow model call
//                can't lose the matrix)
//   insights   - each track's headline and points, written from the finished ratings
// Logic lives in sources.ts and analyse.ts (shared with scripts/market-preview.ts).
//
// Access:
//   - Owner (signed-in JWT): start a run (unless one is already going), or { rerate: true } to rebuild the
//     matrix and readiness from the postings already collected (e.g. after the story bank changes).
//     A run with no progress for STALLED_MS (a stage died: a timeout, or a deploy mid-run) is resumed
//     from its current stage instead of starting again.
//   - The chain itself: the service role key, with { runId, stage }.
//   - Anyone else, including the monthly cron job: start a run only if the last one is 25+ days old.

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { Board, boardKey, boardOf, boardQueue, discover as discoverSearch, DISCOVERY_QUERIES, Found, pool, readBoards, trackOfTitle } from './sources.ts';
import { Track, TRACKS } from '../_shared/level.ts';
import { AnalysedPosting, buildMatrix, capPerCompany, clusterOther, extractBatch, fetchPostingText, Insights, MarketTotals, rateReadiness, RequirementRow, totalsOf, writeInsights } from './analyse.ts';
import { TAXONOMY } from './taxonomy.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY');
const FIRECRAWL_API_KEY = Deno.env.get('FIRECRAWL_API_KEY');
// Used once the first key's credits run out
const FIRECRAWL_KEYS = [FIRECRAWL_API_KEY, Deno.env.get('FIRECRAWL_API_KEY_2')].filter((k): k is string => !!k);
const OWNER_USER_ID = Deno.env.get('OWNER_USER_ID');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const BATCH = 8; // postings per analyse call, to stay well inside the function time limit
const PER_EXTRACT = 2; // postings per extraction call
const MAX_ROUNDS = 25;
const WINDOW_DAYS = 180; // postings older than this drop out of the matrix
const RATED = 40; // requirements sent for readiness rating, per track
const MIN_POSTINGS = 8; // a track with fewer usable postings gets no matrix
const STALLED_MS = 10 * 60_000; // every stage updates the run within a few minutes

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Stage = 'discover' | 'collect' | 'analyse' | 'synthesise' | 'rate' | 'insights';

const chain = (runId: string, stage: Stage, track?: Track) =>
  fetch(`${SUPABASE_URL}/functions/v1/bg-market`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId, stage, track }),
  }).then(r => r.text());

const patchStats = async (db: SupabaseClient, runId: string, patch: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const { data } = await db.from('bg_market_runs').select('stats').eq('id', runId).single();
  await db.from('bg_market_runs').update({ stats: { ...(data?.stats ?? {}), ...patch, touched_at: new Date().toISOString() }, ...extra }).eq('id', runId);
};

const fail = (db: SupabaseClient, runId: string, e: unknown) =>
  db.from('bg_market_runs').update({ status: 'failed', error: e instanceof Error ? e.message : String(e), finished_at: new Date().toISOString() }).eq('id', runId);

// ── Stages ────────────────────────────────────────────────────────────────────

// A slice of the searches per call: Firecrawl allows 20 a minute, so all of them won't fit in one call
const SEARCHES_PER_CALL = 12;

const discover = async (db: SupabaseClient, runId: string) => {
  const { data: run } = await db.from('bg_market_runs').select('stats').eq('id', runId).single();
  const offset = Number(run?.stats?.searched ?? 0);
  const log: string[] = run?.stats?.log ?? [];
  const found = await discoverSearch(FIRECRAWL_KEYS, log, DISCOVERY_QUERIES.slice(offset, offset + SEARCHES_PER_CALL));
  const boards = new Map<string, Board>();
  for (const b of [...((run?.stats?.boards ?? []) as Board[]), ...found.boards]) boards.set(boardKey(b), b);
  const postings = new Map<string, Found>();
  for (const p of [...((run?.stats?.postings ?? []) as Found[]), ...found.postings]) postings.set(p.url, p);
  const searched = offset + SEARCHES_PER_CALL;
  // Out of Firecrawl credits: stop searching and collect from the boards already known
  const outOfCredits = found.outOfCredits || !!run?.stats?.out_of_credits;
  await patchStats(db, runId, { boards: [...boards.values()], postings: [...postings.values()], log, searched, ...(outOfCredits ? { out_of_credits: true } : {}) });
  await chain(runId, searched < DISCOVERY_QUERIES.length && !outOfCredits ? 'discover' : 'collect');
};

// Boards per collect call: reading them all at once can outlast the function's time limit
const BOARDS_PER_CALL = 25;

// Inserts postings not seen before; returns how many were new
const insertFresh = async (db: SupabaseClient, runId: string, userId: string, found: Found[]) => {
  const unique = [...new Map(found.map(f => [f.url, f])).values()];
  if (!unique.length) return 0;
  const { data, error } = await db.from('bg_job_postings').upsert(unique.map(f => ({
    user_id: userId, run_id: runId, url: f.url, source: f.source, title: f.title, track: f.track, company: f.company ?? null,
    location: f.location ?? null, description: f.description ?? null, company_group: f.group ?? null,
  })), { onConflict: 'user_id,url', ignoreDuplicates: true }).select('id');
  if (error) throw error;
  return data?.length ?? 0;
};

const collect = async (db: SupabaseClient, runId: string, userId: string) => {
  const { data: run } = await db.from('bg_market_runs').select('stats').eq('id', runId).single();
  const stats = run?.stats ?? {};
  const log: string[] = stats.log ?? [];

  // First call: queue every board, and store the postings that need no board
  if (!stats.board_queue) {
    const { data: known } = await db.from('bg_job_postings').select('url').eq('user_id', userId);
    // Boards found in earlier runs are read again, so coverage doesn't depend on this run's searches (or credits)
    const fromEarlier = (known ?? []).map(k => boardOf(k.url)).filter((b): b is Board => !!b);
    const queue = boardQueue([...((stats.boards ?? []) as Board[]), ...fromEarlier]);

    // Postings he saved with the extension (the legitimate route for LinkedIn and Seek), and single postings from search
    const { data: saved } = await db.from('jobs').select('id, company, role, location, url, description').eq('user_id', userId);
    const fromSaved: Found[] = (saved ?? [])
      .filter(j => trackOfTitle(j.role ?? '') && (j.description ?? '').length > 300)
      .map(j => ({ url: j.url || `saved:${j.id}`, title: j.role, track: trackOfTitle(j.role)!, company: j.company, location: j.location ?? undefined, description: j.description.slice(0, 7000), source: 'saved' }));
    const singles = (stats.postings ?? []) as Found[];
    const added = await insertFresh(db, runId, userId, [...fromSaved, ...singles]);
    log.push(`saved with the extension: ${fromSaved.length}; single postings from search: ${singles.length}`);
    await patchStats(db, runId, { board_queue: queue, board_offset: 0, found: fromSaved.length + singles.length, new: added, log, boards: undefined, postings: undefined });
    await chain(runId, 'collect');
    return;
  }

  const queue = stats.board_queue as Board[];
  const offset = Number(stats.board_offset ?? 0);
  const { found, failed, withPostings } = await readBoards(queue.slice(offset, offset + BOARDS_PER_CALL));
  const added = await insertFresh(db, runId, userId, found);
  const next = offset + BOARDS_PER_CALL;
  const totals = {
    found: Number(stats.found ?? 0) + found.length,
    new: Number(stats.new ?? 0) + added,
    boards_failed: Number(stats.boards_failed ?? 0) + failed,
    boards_with_postings: Number(stats.boards_with_postings ?? 0) + withPostings,
  };
  if (next < queue.length) {
    await patchStats(db, runId, { ...totals, board_offset: next });
    await chain(runId, 'collect');
    return;
  }
  log.push(`boards: ${queue.length} read, ${totals.boards_failed} failed, ${totals.boards_with_postings} with postings; ${totals.found} postings found, ${totals.new} new`);
  await patchStats(db, runId, { ...totals, log, board_queue: undefined, board_offset: undefined }, { status: 'analysing' });
  await chain(runId, 'analyse');
};

const analyse = async (db: SupabaseClient, runId: string, userId: string) => {
  const { data: run } = await db.from('bg_market_runs').select('stats').eq('id', runId).single();
  const round = Number(run?.stats?.rounds ?? 0) + 1;
  const { data: batch } = await db.from('bg_job_postings').select('id, url, title, track, company, location, description, company_group')
    .eq('user_id', userId).eq('status', 'new').order('created_at').limit(BATCH);

  if (batch?.length && round <= MAX_ROUNDS) {
    // Fetch text where the source didn't give it; a closed page is marked gone
    const withText = await pool(batch, 4, async p => {
      if (p.description && p.description.length > 300) return p;
      try {
        const d = await fetchPostingText(FIRECRAWL_KEYS, p.url);
        if (!d) { await db.from('bg_job_postings').update({ status: 'gone' }).eq('id', p.id); return null; }
        return { ...p, description: d };
      } catch {
        await db.from('bg_job_postings').update({ status: 'failed' }).eq('id', p.id);
        return null;
      }
    });
    const live = withText.filter((p): p is NonNullable<typeof p> => !!p);

    const groups: (typeof live)[] = [];
    for (let i = 0; i < live.length; i += PER_EXTRACT) groups.push(live.slice(i, i + PER_EXTRACT));
    await pool(groups, 4, async g => {
      try {
        const extracted = await extractBatch(GEMINI_API_KEY!, g.map(p => ({ id: p.id, title: p.title, track: p.track, company: p.company, location: p.location, description: p.description! })));
        await Promise.all(g.map(p => {
          const e = extracted.get(p.id);
          if (!e) return db.from('bg_job_postings').update({ status: 'failed', description: p.description }).eq('id', p.id);
          return db.from('bg_job_postings').update({
            status: e.in_scope ? 'analysed' : 'out_of_scope',
            description: p.description,
            company: p.company || e.company,
            location: p.location || e.location,
            level: e.level,
            company_group: p.company_group ?? e.company_group,
            extracted: { scope_note: e.scope_note, domain: e.domain, years_min: e.years_min, ai_role: e.ai_role, salary: e.salary, requirements: e.requirements },
          }).eq('id', p.id);
        }));
      } catch (e) {
        console.error('extract batch failed:', e);
        await db.from('bg_job_postings').update({ status: 'failed' }).in('id', g.map(p => p.id));
      }
    });
    await patchStats(db, runId, { rounds: round });
    await chain(runId, 'analyse');
    return;
  }

  await db.from('bg_market_runs').update({ status: 'synthesising' }).eq('id', runId);
  await chain(runId, 'synthesise');
};

const synthesise = async (db: SupabaseClient, runId: string, userId: string) => {
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const { data: rows } = await db.from('bg_job_postings').select('id, title, track, company, level, company_group, extracted')
    .eq('user_id', userId).eq('status', 'analysed').gte('first_seen', since);
  const all: AnalysedPosting[] = (rows ?? []).filter(r => r.level && r.extracted).map(r => ({
    id: r.id, title: r.title, company: r.company ?? '', track: r.track, level: r.level, group: r.company_group ?? 'other',
    requirements: r.extracted.requirements ?? [], yearsMin: r.extracted.years_min ?? null,
  }));

  const totals: Partial<Record<Track, MarketTotals>> = {};
  const insert: Record<string, unknown>[] = [];
  for (const track of TRACKS) {
    // The same role can be posted on two sites (a careers page and its Workday board): keep one
    const seen = new Set<string>();
    const unique = all.filter(p => p.track === track).filter(p => {
      const k = `${p.company.toLowerCase()}|${p.title.toLowerCase().replace(/\W+/g, ' ').trim()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const postings = capPerCompany(unique);
    if (postings.length < MIN_POSTINGS) continue;
    const extra = await clusterOther(GEMINI_API_KEY!, postings).catch(() => []);
    const matrix = buildMatrix(postings, [...TAXONOMY, ...extra], track);
    totals[track] = totalsOf(postings, track);
    insert.push(...matrix.map(r => ({
      user_id: userId, track, req_key: r.key, name: r.name, category: r.category, kind: r.kind, stats: r.stats, examples: r.examples, updated_at: new Date().toISOString(),
    })));
  }
  const tracks = TRACKS.filter(t => totals[t]);
  if (!tracks.length) throw new Error(`Not enough usable postings for a matrix (need ${MIN_POSTINGS} in a track)`);

  // Rebuild the matrices in full; readiness is filled in by the rate stage
  await db.from('bg_requirements').delete().eq('user_id', userId);
  const { error } = await db.from('bg_requirements').insert(insert);
  if (error) throw error;
  await patchStats(db, runId, { totals });
  await chain(runId, 'rate', tracks[0]);
};

const rate = async (db: SupabaseClient, runId: string, userId: string, track: Track) => {
  const { data: run } = await db.from('bg_market_runs').select('stats').eq('id', runId).single();
  const totals = run?.stats?.totals ?? {};
  const { data: rows } = await db.from('bg_requirements').select('req_key, name, category, kind, stats, examples').eq('user_id', userId).eq('track', track);
  const matrix: RequirementRow[] = (rows ?? []).map(r => ({ key: r.req_key, name: r.name, category: r.category, kind: r.kind, stats: r.stats, examples: r.examples }))
    .sort((a, b) => b.stats.core - a.stats.core || b.stats.counts.all - a.stats.counts.all);

  const { data: stories } = await db.from('bg_stories').select('title, competencies, strength, situation, result').eq('user_id', userId).order('position');
  const toRate = matrix.filter(r => r.stats.core >= 0.05 || r.stats.counts.all >= 3).slice(0, RATED);
  const ratings = await rateReadiness(
    GEMINI_API_KEY!, toRate, totals[track] as MarketTotals,
    (stories ?? []).map(s => ({ title: s.title, competencies: s.competencies, strength: s.strength, summary: `${s.situation} ${s.result}`.slice(0, 300) })),
    await profileOf(db, userId),
  );
  await Promise.all(ratings.map(x => db.from('bg_requirements')
    .update({ readiness: x.readiness, evidence: x.evidence, next_step: x.next_step })
    .eq('user_id', userId).eq('track', track).eq('req_key', x.key)));

  const next = TRACKS.slice(TRACKS.indexOf(track) + 1).find(t => totals[t]);
  await chain(runId, next ? 'rate' : 'insights', next);
};

const insights = async (db: SupabaseClient, runId: string, userId: string) => {
  const { data: run } = await db.from('bg_market_runs').select('stats').eq('id', runId).single();
  const totals = run?.stats?.totals ?? {};
  const profile = await profileOf(db, userId);
  const { data: rows } = await db.from('bg_requirements').select('track, req_key, name, category, kind, stats, examples, readiness').eq('user_id', userId);
  const result: Partial<Record<Track, Insights>> = {};
  await Promise.all(TRACKS.filter(t => totals[t]).map(async track => {
    const rated = (rows ?? []).filter(r => r.track === track && r.readiness)
      .map(r => ({ key: r.req_key, name: r.name, category: r.category, kind: r.kind, stats: r.stats, examples: r.examples, readiness: r.readiness }))
      .sort((a, b) => b.stats.core - a.stats.core);
    result[track] = await writeInsights(GEMINI_API_KEY!, rated, totals[track] as MarketTotals, profile);
  }));
  await db.from('bg_market_runs').update({ status: 'done', insights: result, finished_at: new Date().toISOString() }).eq('id', runId);
};

// A run stalled after its matrix was built: re-rate from the first track (rating is idempotent)
const insightsOrRate = (stats: { totals?: Partial<Record<Track, unknown>> }) => {
  const first = TRACKS.find(t => stats.totals?.[t]);
  return (d: SupabaseClient, r: string, u: string) => (first ? rate(d, r, u, first) : insights(d, r, u));
};

// His CV when stored (it states titles and years exactly), else the strategy memo
const profileOf = async (db: SupabaseClient, userId: string) => {
  const { data: facts } = await db.from('user_facts').select('fact_key, fact_value').eq('user_id', userId).in('fact_key', ['cv', 'strategy_memo']);
  const fact = (k: string) => facts?.find(f => f.fact_key === k)?.fact_value;
  const value = fact('cv') ?? fact('strategy_memo');
  return typeof value === 'string' ? value.slice(0, 9000) : '';
};

// ── HTTP ──────────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!GEMINI_API_KEY || !FIRECRAWL_API_KEY || !OWNER_USER_ID) return json({ error: 'The Market Analyst is not configured' }, 503);

  let body: { runId?: string; stage?: Stage; track?: Track; rerate?: boolean } = {};
  try { body = await req.json(); } catch { /* empty body is fine */ }
  const authHeader = req.headers.get('Authorization') ?? '';
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  const runInBackground = (p: Promise<unknown>) => {
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(p);
    else p.catch(() => {});
  };

  // A stage of a running chain
  if (body.runId && body.stage) {
    if (authHeader !== `Bearer ${SERVICE_ROLE_KEY}`) return json({ error: 'Forbidden' }, 403);
    const runId = body.runId;
    const track: Track = body.track === 'pm' ? 'pm' : 'ba';
    const stage = {
      discover: (d: SupabaseClient, r: string) => discover(d, r),
      collect, analyse, synthesise, insights,
      rate: (d: SupabaseClient, r: string, u: string) => rate(d, r, u, track),
    }[body.stage];
    if (!stage) return json({ error: 'Unknown stage' }, 400);
    runInBackground(stage(db, runId, OWNER_USER_ID).catch(async e => { console.error(`${body.stage} failed:`, e); await fail(db, runId, e); }));
    return json({ status: 'running', stage: body.stage }, 202);
  }

  // Starting a run
  let isOwner = false;
  if (authHeader) {
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await userClient.auth.getUser();
    isOwner = user?.id === OWNER_USER_ID;
  }
  const { data: last } = await db.from('bg_market_runs').select('id, status, started_at, stats').eq('user_id', OWNER_USER_ID).order('started_at', { ascending: false }).limit(1).maybeSingle();
  const lastAgeMs = last ? Date.now() - new Date(last.started_at).getTime() : Infinity;
  const idleMs = last ? Date.now() - new Date(last.stats?.touched_at ?? last.started_at).getTime() : Infinity;
  // Abandoned for a day: give up on it, so it can't block the monthly run
  if (last && !['done', 'failed'].includes(last.status) && idleMs > 86_400_000) {
    await fail(db, last.id, 'Stalled and abandoned');
    last.status = 'failed';
  }
  if (last && !['done', 'failed'].includes(last.status)) {
    if (idleMs < STALLED_MS) return json({ status: 'running', runId: last.id }, 202);
    if (!isOwner) return json({ error: 'The last run stalled; only the owner can resume it' }, 403);
    // Resume from the stage it was in
    const stats = last.stats ?? {};
    const resume = last.status === 'analysing' ? analyse
      : last.status === 'synthesising' ? (stats.totals ? insightsOrRate(stats) : synthesise)
        : (Number(stats.searched ?? 0) < DISCOVERY_QUERIES.length && !stats.out_of_credits ? (d: SupabaseClient, r: string) => discover(d, r) : collect);
    await patchStats(db, last.id, { resumed: (Number(stats.resumed ?? 0)) + 1 });
    runInBackground(resume(db, last.id, OWNER_USER_ID).catch(async e => { console.error('resume failed:', e); await fail(db, last.id, e); }));
    return json({ status: 'resumed', runId: last.id }, 202);
  }
  if (!isOwner && (body.rerate || lastAgeMs < 25 * 86_400_000)) return json({ error: 'A run happened recently; only the owner can start another' }, 403);

  if (body.rerate) {
    const { data: run, error } = await db.from('bg_market_runs').insert({ user_id: OWNER_USER_ID, status: 'synthesising' }).select('id').single();
    if (error) return json({ error: error.message }, 500);
    runInBackground(synthesise(db, run.id, OWNER_USER_ID).catch(async e => { console.error('synthesise failed:', e); await fail(db, run.id, e); }));
    return json({ status: 'started', runId: run.id }, 202);
  }

  const { data: run, error } = await db.from('bg_market_runs').insert({ user_id: OWNER_USER_ID }).select('id').single();
  if (error) return json({ error: error.message }, 500);
  runInBackground(discover(db, run.id).catch(async e => { console.error('discover failed:', e); await fail(db, run.id, e); }));
  return json({ status: 'started', runId: run.id }, 202);
});
