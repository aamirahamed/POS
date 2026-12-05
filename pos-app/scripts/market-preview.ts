// Runs the whole market analysis locally without the database and writes the result to a file, for
// checking sources, extraction and readiness after changes:
//
//   npx --yes tsx scripts/market-preview.ts [out.json] [--limit N]
//
// Reads GEMINI_API_KEY and FIRECRAWL_API_KEY (and FIRECRAWL_API_KEY_2, the backup) from supabase/functions/.env. Readiness uses the drafted
// story bank and CV in private/, so write the output there too (it is personal).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { collectBoards, discover, Found, pool } from '../supabase/functions/bg-market/sources.ts';
import { AnalysedPosting, buildMatrix, capPerCompany, clusterOther, extractBatch, fetchPostingText, rateReadiness, totalsOf, TRACK_LEVELS, writeInsights } from '../supabase/functions/bg-market/analyse.ts';
import { TRACKS } from '../supabase/functions/_shared/level.ts';
import { TAXONOMY } from '../supabase/functions/bg-market/taxonomy.ts';

const env = Object.fromEntries(readFileSync(new URL('../supabase/functions/.env', import.meta.url), 'utf8')
    .split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const geminiKey = process.env.GEMINI_API_KEY ?? env.GEMINI_API_KEY;
const firecrawlKey = [process.env.FIRECRAWL_API_KEY ?? env.FIRECRAWL_API_KEY, env.FIRECRAWL_API_KEY_2].filter((k): k is string => !!k);
if (!geminiKey || !firecrawlKey.length) throw new Error('Need GEMINI_API_KEY and FIRECRAWL_API_KEY');

const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '../private/market-preview.json';
const limitArg = process.argv.indexOf('--limit');
const limit = limitArg > 0 ? Number(process.argv[limitArg + 1]) : Infinity;
const PRIVATE = new URL('../../private/', import.meta.url);
const t0 = Date.now();
const secs = () => `${Math.round((Date.now() - t0) / 1000)}s`;

(async () => {
    const log: string[] = [];
    const discovered = await discover(firecrawlKey, log);
    const boards = await collectBoards(discovered.boards, log);
    const byUrl = new Map<string, Found>();
    for (const f of [...boards, ...discovered.postings]) if (!byUrl.has(f.url)) byUrl.set(f.url, f);
    const found = [...byUrl.values()].slice(0, limit);
    console.log(log.join('\n'), `\n${found.length} unique postings (${secs()})`);

    const withText = await pool(found, 5, async f => {
        if (f.description && f.description.length > 300) return f;
        try { const d = await fetchPostingText(firecrawlKey, f.url); return d ? { ...f, description: d } : null; } catch { return null; }
    });
    const live = withText.filter((f): f is Found & { description: string } => !!f);
    console.log(`${live.length} with text, ${found.length - live.length} gone or failed (${secs()})`);

    const batches: (typeof live)[] = [];
    for (let i = 0; i < live.length; i += 2) batches.push(live.slice(i, i + 2));
    const extracted = (await pool(batches, 4, async b => {
        try {
            const m = await extractBatch(geminiKey, b.map((f, i) => ({ id: String(i), title: f.title, track: f.track, company: f.company, location: f.location, description: f.description })));
            return b.map((f, i) => ({ f, e: m.get(String(i)) }));
        } catch (e) { console.log('extract failed:', e instanceof Error ? e.message : e); return []; }
    })).flat();
    const inScope = extracted.filter(x => x.e?.in_scope);
    console.log(`${extracted.length} extracted, ${inScope.length} in scope (${secs()})`);
    for (const x of extracted.filter(x => x.e && !x.e.in_scope).slice(0, 12)) console.log(`  out: ${x.f.title} @ ${x.e!.company} — ${x.e!.scope_note}`);

    const storiesFile = new URL('story-bank-draft.json', PRIVATE);
    const stories = existsSync(storiesFile) ? JSON.parse(readFileSync(storiesFile, 'utf8')).map((s: { title: string; competencies: string[]; strength: string; situation: string; result: string }) =>
        ({ title: s.title, competencies: s.competencies, strength: s.strength, summary: `${s.situation} ${s.result}`.slice(0, 300) })) : [];
    const profileFile = new URL('cv_v2.md', PRIVATE);
    const profile = existsSync(profileFile) ? readFileSync(profileFile, 'utf8').slice(0, 9000) : '';

    const result: Record<string, unknown> = {};
    for (const track of TRACKS) {
        const seen = new Set<string>();
        const unique = inScope.filter(x => x.f.track === track).filter(x => { const k = `${x.e!.company.toLowerCase()}|${x.f.title.toLowerCase().replace(/\W+/g, ' ').trim()}`; if (seen.has(k)) return false; seen.add(k); return true; });
        const postings: AnalysedPosting[] = capPerCompany(unique.map((x, i) => ({ id: String(i), title: x.f.title, company: x.e!.company, track, level: x.e!.level, group: x.f.group ?? x.e!.company_group, requirements: x.e!.requirements, yearsMin: x.e!.years_min })));
        if (postings.length < 8) { console.log(`\n${track}: only ${postings.length} postings, no matrix`); continue; }
        const extra = await clusterOther(geminiKey, postings);
        const rows = buildMatrix(postings, [...TAXONOMY, ...extra], track);
        const totals = totalsOf(postings, track);
        const rated = rows.filter(r => r.stats.core >= 0.05 || r.stats.counts.all >= 3).slice(0, 40);
        const ratings = await rateReadiness(geminiKey, rated, totals, stories, profile);
        const insights = await writeInsights(geminiKey, rows.map(r => ({ ...r, readiness: ratings.find(x => x.key === r.key)?.readiness ?? null })).filter(r => r.readiness), totals, profile);
        result[track] = { totals, insights, rows: rows.map(r => ({ ...r, rating: ratings.find(x => x.key === r.key) ?? null })) };

        const senior = TRACK_LEVELS[track].senior;
        console.log(`\n===== ${track.toUpperCase()} (${secs()}) =====\nTOTALS`, JSON.stringify(totals));
        console.log('INSIGHTS:', insights.headline, '\n -', insights.points.join('\n - '));
        console.log('TOP REQUIREMENTS (share of core | required | senior | readiness):');
        for (const r of rows.slice(0, 25)) console.log(`  ${String(Math.round(r.stats.core * 100)).padStart(3)}% ${String(Math.round(r.stats.core_must * 100)).padStart(3)}% ${String(Math.round((r.stats.by_level[senior] ?? 0) * 100)).padStart(3)}%  ${(ratings.find(x => x.key === r.key)?.readiness ?? '-').padEnd(7)} ${r.name}`);
    }
    writeFileSync(out, JSON.stringify({ ...result, postings: inScope.map(x => ({ url: x.f.url, title: x.f.title, track: x.f.track, source: x.f.source, ...x.e })) }, null, 2));
    console.log(`\n→ ${out}`);
})().catch(e => { console.error(e); process.exit(1); });
