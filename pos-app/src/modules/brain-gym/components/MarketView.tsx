import { FC, useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { AlertCircle, BarChart3, BookOpen, Building2, ChevronDown, ChevronRight, ExternalLink, Loader2, RefreshCw, Sparkles, Target } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useMarketStore } from '@/store/useMarketStore';
import { isRunActive, isRunStalled, GROUP_LABEL, LEVEL_LABEL, MarketGroup, MarketInsights, MarketLevel, MarketRequirement, MarketRun, MarketTotals, Readiness, Track, TRACK_INFO } from '../market';
import { Panel } from './ProgressViews';

const GROUPS: MarketGroup[] = ['big_tech', 'scaleup', 'enterprise'];
const LEVEL_COLOURS = ['#a5b4fc', '#818cf8', '#6366f1', '#475569'];

// Columns: requirement, share bar, one per level, a gap, one per company group, readiness
const matrixColumns = (levels: number) => `minmax(0,1fr) 150px repeat(${levels},56px) 12px repeat(${GROUPS.length},52px) 72px`;

// Runs from before tracks stored one PM headline instead of one per track
const insightsFor = (run: MarketRun, track: Track): MarketInsights | null => {
    const i = run.insights as (Partial<Record<Track, MarketInsights>> & Partial<MarketInsights>) | null;
    if (!i) return null;
    if (i[track]) return i[track]!;
    return track === 'pm' && i.headline ? { headline: i.headline, points: i.points ?? [] } : null;
};
const totalsFor = (run: MarketRun, track: Track): MarketTotals | undefined => {
    const t = run.stats.totals as (Partial<Record<Track, MarketTotals>> & Partial<MarketTotals>) | undefined;
    if (!t) return undefined;
    if (t[track]) return t[track];
    return track === 'pm' && typeof t.postings === 'number' ? (t as MarketTotals) : undefined;
};

const READINESS: Record<Readiness, { label: string; className: string; dot: string }> = {
    ready: { label: 'Ready', className: 'text-emerald-300 bg-emerald-400/10 border-emerald-400/30', dot: 'bg-emerald-400' },
    partial: { label: 'Partial', className: 'text-amber-200 bg-amber-300/10 border-amber-300/30', dot: 'bg-amber-300' },
    gap: { label: 'Gap', className: 'text-rose-200 bg-rose-400/10 border-rose-400/30', dot: 'bg-rose-400' },
};

const pct = (n: number) => `${Math.round(n * 100)}%`;

const ReadinessChip: FC<{ readiness: Readiness | null }> = ({ readiness }) =>
    readiness ? (
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${READINESS[readiness].className}`}>{READINESS[readiness].label}</span>
    ) : <span className="text-[10px] text-text-secondary/50">not rated</span>;

// A share shown as a tinted cell; "–" when there were no postings in that column
const HeatCell: FC<{ share: number; empty: boolean }> = ({ share, empty }) => (
    <div
        className="h-7 rounded-md flex items-center justify-center text-[11px] font-semibold"
        style={{ background: empty ? 'transparent' : `rgba(129, 140, 248, ${0.06 + share * 0.6})`, color: share > 0.45 ? '#fff' : 'var(--color-text-secondary, #9ca3af)' }}
    >
        {empty ? '–' : pct(share)}
    </div>
);

const RunStatus: FC<{ run: MarketRun }> = ({ run }) => {
    if (isRunStalled(run)) return <span className="flex items-center gap-1.5 text-xs text-amber-200"><AlertCircle size={13} /> The last run stalled. Refresh postings resumes it.</span>;
    const label = run.status === 'collecting' ? 'Collecting postings…'
        : run.status === 'analysing' ? `Reading postings${run.stats.new ? ` (${run.stats.new} new)` : ''}…`
            : run.status === 'synthesising' ? 'Building the matrix and rating your readiness…' : null;
    if (run.status === 'failed') return <span className="flex items-center gap-1.5 text-xs text-rose-300"><AlertCircle size={13} /> Last run failed: {run.error}</span>;
    if (!label) return null;
    return <span className="flex items-center gap-1.5 text-xs text-accent"><Loader2 size={13} className="animate-spin" /> {label}</span>;
};

// ── One row of the matrix ────────────────────────────────────────────────────

const MatrixRow: FC<{ req: MarketRequirement; totals: MarketTotals | undefined; levels: MarketLevel[]; open: boolean; onToggle: () => void }> = ({ req, totals, levels, open, onToggle }) => (
    <>
        <button onClick={onToggle} style={{ gridTemplateColumns: matrixColumns(levels.length) }} className={`grid items-center gap-1.5 px-3 py-1.5 rounded-lg text-left ${open ? 'bg-surface-hover' : 'hover:bg-surface-hover/60'}`}>
            <div className="flex items-center gap-1.5 min-w-0">
                {open ? <ChevronDown size={13} className="text-text-secondary shrink-0" /> : <ChevronRight size={13} className="text-text-secondary shrink-0" />}
                <span className="text-sm text-text-primary truncate">{req.name}</span>
                {req.kind === 'fixed' && <span className="text-[9px] uppercase tracking-wider text-text-secondary/70 border border-border rounded px-1 shrink-0">fixed</span>}
            </div>
            <div className="flex items-center gap-2">
                <div className="flex-1 h-2.5 bg-background rounded-full overflow-hidden relative">
                    <div className="absolute inset-y-0 left-0 bg-accent/35 rounded-full" style={{ width: pct(req.stats.core) }} />
                    <div className="absolute inset-y-0 left-0 bg-accent rounded-full" style={{ width: pct(req.stats.core_must) }} />
                </div>
                <span className="text-xs font-bold text-text-primary w-9 text-right">{pct(req.stats.core)}</span>
            </div>
            {levels.map(l => <HeatCell key={l} share={req.stats.by_level[l] ?? 0} empty={!totals?.by_level[l]} />)}
            <div />
            {GROUPS.map(g => <HeatCell key={g} share={req.stats.by_group[g]} empty={!totals?.by_group[g]} />)}
            <div className="flex justify-end"><ReadinessChip readiness={req.readiness} /></div>
        </button>
        {open && (
            <div className="grid grid-cols-2 gap-6 px-9 py-4 mb-1 border-l-2 border-accent/30 ml-3">
                <div className="flex flex-col gap-2">
                    <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary/70">How postings put it</div>
                    {req.examples.map((e, i) => (
                        <div key={i} className="text-xs leading-relaxed">
                            <span className="text-text-primary">"{e.text}"</span>
                            <span className="text-text-secondary"> · {e.company}, {e.title}</span>
                        </div>
                    ))}
                </div>
                <div className="flex flex-col gap-3">
                    {req.evidence.length > 0 && (
                        <div className="flex flex-col gap-1.5">
                            <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary/70">Your evidence</div>
                            {req.evidence.map((e, i) => (
                                <div key={i} className="flex gap-2 text-xs leading-relaxed">
                                    {e.type === 'story' ? <BookOpen size={13} className="text-sky-300 shrink-0 mt-0.5" /> : <Target size={13} className="text-emerald-300 shrink-0 mt-0.5" />}
                                    <span><span className="text-text-primary font-medium">{e.ref}</span><span className="text-text-secondary">: {e.note}</span></span>
                                </div>
                            ))}
                        </div>
                    )}
                    {req.nextStep && (
                        <div className="rounded-xl border border-accent/25 bg-accent/5 px-3 py-2.5 text-xs text-text-primary leading-relaxed">
                            <span className="font-semibold text-accent">{req.kind === 'fixed' ? 'In an interview: ' : 'Next step: '}</span>{req.nextStep}
                        </div>
                    )}
                </div>
            </div>
        )}
    </>
);

// ── The tab ──────────────────────────────────────────────────────────────────

export const MarketView: FC = () => {
    const { latest, lastDone, requirements: allRequirements, postings: allPostings, loaded, error, starting, load, refresh, rerate } = useMarketStore();
    const [track, setTrack] = useState<Track>('ba');
    const [category, setCategory] = useState<string | null>(null);
    const [kind, setKind] = useState<'all' | 'buildable' | 'fixed'>('all');
    const [openKey, setOpenKey] = useState<string | null>(null);
    const [showPostings, setShowPostings] = useState(false);

    useEffect(() => { if (!loaded) load(); }, [loaded, load]);

    const info = TRACK_INFO[track];
    const requirements = useMemo(() => allRequirements.filter(r => r.track === track), [allRequirements, track]);
    const postings = useMemo(() => allPostings.filter(p => p.track === track), [allPostings, track]);
    const totals = lastDone ? totalsFor(lastDone, track) : undefined;
    const insights = lastDone ? insightsFor(lastDone, track) : null;
    const categories = useMemo(() => [...new Set(requirements.map(r => r.category))], [requirements]);
    const visible = requirements.filter(r => (!category || r.category === category) && (kind === 'all' || r.kind === kind));
    const gaps = requirements.filter(r => r.kind === 'buildable' && (r.readiness === 'gap' || r.readiness === 'partial')).slice(0, 6);
    const fixed = requirements.filter(r => r.kind === 'fixed' && r.nextStep).slice(0, 5);
    const companies = useMemo(() => {
        const counts = new Map<string, number>();
        for (const p of postings) if (p.company) counts.set(p.company, (counts.get(p.company) ?? 0) + 1);
        return [...counts.entries()].sort((a, b) => b[1] - a[1]);
    }, [postings]);
    const isRunning = isRunActive(latest) && !isRunStalled(latest);
    const readyCount = requirements.filter(r => r.readiness === 'ready').length;
    const rated = requirements.filter(r => r.readiness).length;

    if (!loaded) return <div className="flex justify-center p-12"><Loader2 className="animate-spin text-accent" /></div>;

    if (!lastDone) {
        return (
            <div className="bg-surface border border-border rounded-3xl p-12 flex flex-col items-center gap-4 text-center">
                <BarChart3 size={30} className="text-accent" />
                <div className="text-lg font-bold text-text-primary">What do Senior BA and PM roles actually ask for?</div>
                <p className="text-sm text-text-secondary max-w-xl leading-relaxed">
                    The Market Analyst reads real BA and PM postings in Melbourne, Sydney and remote Australia, maps every requirement,
                    and rates your readiness against each one with evidence from your stories. A run takes 5–10 minutes.
                </p>
                {latest && <RunStatus run={latest} />}
                {!isRunning && <Button onClick={refresh} disabled={starting}>{starting ? <Loader2 className="animate-spin" /> : <Sparkles />} Run the analysis</Button>}
                {error && <div className="text-xs text-rose-300">{error}</div>}
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-6">
            {/* ── Headline ─────────────────────────────────────────── */}
            <div className="bg-surface border border-border rounded-3xl p-6 flex flex-col gap-5">
                <div className="flex items-start justify-between gap-6">
                    <div className="flex flex-col gap-2 min-w-0">
                        <div className="flex items-center gap-3">
                            <div className="bg-background/60 p-0.5 rounded-lg border border-border flex">
                                {(['ba', 'pm'] as const).map(t => (
                                    <button key={t} onClick={() => { setTrack(t); setOpenKey(null); setCategory(null); }} className={`text-xs font-semibold px-3 py-1 rounded-md ${track === t ? 'bg-accent/15 text-accent' : 'text-text-secondary hover:text-text-primary'}`}>{TRACK_INFO[t].label}</button>
                                ))}
                            </div>
                            <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary/70">Melbourne, Sydney, remote</div>
                        </div>
                        {insights ? <div className="text-lg font-semibold text-text-primary leading-snug">{insights.headline}</div>
                            : <div className="text-sm text-text-secondary">No {info.label} analysis yet. Refresh postings to collect them.</div>}
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0">
                        <div className="flex items-center gap-3">
                            <button onClick={rerate} disabled={isRunning || starting} title="Re-rate your readiness from the postings already collected, e.g. after answering story questions" className="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary disabled:opacity-50">
                                <Target size={13} /> Re-rate me
                            </button>
                            <button onClick={refresh} disabled={isRunning || starting} title="Collect new postings and rebuild everything (10-15 minutes)" className="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary disabled:opacity-50">
                                <RefreshCw size={13} className={isRunning ? 'animate-spin' : ''} /> Refresh postings
                            </button>
                        </div>
                        <span className="text-[11px] text-text-secondary/70">Updated {format(new Date(lastDone.finishedAt ?? lastDone.startedAt), 'd MMM')} · monthly</span>
                        {latest && <RunStatus run={latest} />}
                        {lastDone.stats.out_of_credits && (
                            <span className="flex items-center gap-1.5 text-[11px] text-amber-200" title="Firecrawl had no credits left, so this run read only the company boards already known">
                                <AlertCircle size={12} /> Search credits ran out; known boards only
                            </span>
                        )}
                    </div>
                </div>

                <div className="grid grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,2fr)] gap-3">
                    <div className="rounded-2xl border border-border bg-background/40 px-4 py-3">
                        <div className="text-2xl font-black text-text-primary">{totals?.postings ?? postings.length}</div>
                        <div className="text-[11px] text-text-secondary">postings read</div>
                    </div>
                    <div className="rounded-2xl border border-border bg-background/40 px-4 py-3">
                        <div className="text-2xl font-black text-text-primary">{companies.length}</div>
                        <div className="text-[11px] text-text-secondary">companies</div>
                    </div>
                    <div className="rounded-2xl border border-border bg-background/40 px-4 py-3">
                        <div className="text-2xl font-black text-emerald-300">{readyCount}<span className="text-sm text-text-secondary font-semibold">/{rated}</span></div>
                        <div className="text-[11px] text-text-secondary">requirements you're ready for</div>
                    </div>
                    <div className="rounded-2xl border border-border bg-background/40 px-4 py-3 flex flex-col gap-2 justify-center">
                        {totals && (
                            <>
                                <div className="flex h-2.5 rounded-full overflow-hidden">
                                    {info.levels.map((l, i) => (totals.by_level[l] ?? 0) > 0 && (
                                        <div key={l} style={{ width: pct((totals.by_level[l] ?? 0) / totals.postings), background: LEVEL_COLOURS[i] }} />
                                    ))}
                                </div>
                                <div className="flex gap-3 text-[11px] text-text-secondary">
                                    {info.levels.map((l, i) => (
                                        <span key={l} className="flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: LEVEL_COLOURS[i] }} />{LEVEL_LABEL[l]} {totals.by_level[l] ?? 0}</span>
                                    ))}
                                </div>
                            </>
                        )}
                    </div>
                </div>

                {insights && insights.points.length > 0 && (
                    <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                        {insights.points.map((p, i) => (
                            <div key={i} className="flex gap-2 text-sm text-text-secondary leading-relaxed"><Sparkles size={14} className="text-accent shrink-0 mt-1" />{p}</div>
                        ))}
                    </div>
                )}
                {error && <div className="text-xs text-rose-300">{error}</div>}
            </div>

            <div className="grid grid-cols-[1fr_340px] gap-6 items-start">
                {/* ── Matrix ───────────────────────────────────────── */}
                <div className="bg-surface border border-border rounded-3xl p-5 flex flex-col gap-3 min-w-0">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex gap-1.5 flex-wrap">
                            <button onClick={() => setCategory(null)} className={`text-xs px-2.5 py-1 rounded-full border ${!category ? 'border-accent/50 bg-accent/10 text-accent' : 'border-border text-text-secondary hover:text-text-primary'}`}>All</button>
                            {categories.map(c => (
                                <button key={c} onClick={() => setCategory(category === c ? null : c)} className={`text-xs px-2.5 py-1 rounded-full border ${category === c ? 'border-accent/50 bg-accent/10 text-accent' : 'border-border text-text-secondary hover:text-text-primary'}`}>{c}</button>
                            ))}
                        </div>
                        <div className="bg-background/60 p-0.5 rounded-lg border border-border flex">
                            {(['all', 'buildable', 'fixed'] as const).map(k => (
                                <button key={k} onClick={() => setKind(k)} className={`text-xs px-2.5 py-1 rounded-md capitalize ${kind === k ? 'bg-surface-hover text-text-primary' : 'text-text-secondary'}`}>{k}</button>
                            ))}
                        </div>
                    </div>

                    <div style={{ gridTemplateColumns: matrixColumns(info.levels.length) }} className="grid gap-1.5 px-3 text-[10px] font-bold uppercase tracking-wider text-text-secondary/70 border-b border-border pb-2">
                        <div>Requirement</div>
                        <div title="Share of core postings; the solid part is where it's required">{info.core.map(l => LEVEL_LABEL[l]).join(' + ')} postings</div>
                        {info.levels.map(l => <div key={l} className="text-center">{LEVEL_LABEL[l].split(' / ')[0]}</div>)}
                        <div />
                        {GROUPS.map(g => <div key={g} className="text-center">{GROUP_LABEL[g].split(' ')[0]}</div>)}
                        <div className="text-right">You</div>
                    </div>
                    <div className="flex flex-col">
                        {visible.map(r => <MatrixRow key={r.reqKey} req={r} totals={totals} levels={info.levels} open={openKey === r.reqKey} onToggle={() => setOpenKey(openKey === r.reqKey ? null : r.reqKey)} />)}
                    </div>
                    <div className="text-[11px] text-text-secondary/70 px-3">
                        Bars: solid = required, faded = mentioned. Level columns are the share of postings at that level; company columns cover {track === 'pm' ? 'APM, PM and Senior roles' : 'all BA roles'}.
                    </div>
                </div>

                {/* ── Side panels ──────────────────────────────────── */}
                <div className="flex flex-col gap-6">
                    <Panel title="Gaps worth closing first">
                        {gaps.length === 0 ? <div className="text-sm text-text-secondary">No buildable gaps in the rated requirements.</div> : gaps.map(r => (
                            <button key={r.reqKey} onClick={() => { setCategory(null); setKind('all'); setOpenKey(r.reqKey); }} className="flex flex-col gap-1 text-left rounded-xl hover:bg-surface-hover px-2 py-1.5 -mx-2">
                                <div className="flex items-center gap-2">
                                    <span className={`w-2 h-2 rounded-full shrink-0 ${READINESS[r.readiness!].dot}`} />
                                    <span className="text-sm text-text-primary flex-1">{r.name}</span>
                                    <span className="text-xs font-bold text-text-secondary">{pct(r.stats.core)}</span>
                                </div>
                                {r.nextStep && <div className="text-[11px] text-text-secondary leading-relaxed pl-4">{r.nextStep}</div>}
                            </button>
                        ))}
                    </Panel>

                    {fixed.length > 0 && (
                        <Panel title="Fixed requirements: how to handle them">
                            {fixed.map(r => (
                                <div key={r.reqKey} className="flex flex-col gap-1">
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm text-text-primary flex-1">{r.name}</span>
                                        <ReadinessChip readiness={r.readiness} />
                                    </div>
                                    <div className="text-[11px] text-text-secondary leading-relaxed">{r.nextStep}</div>
                                </div>
                            ))}
                        </Panel>
                    )}

                    <Panel title={`Who's hiring (${companies.length})`}>
                        <div className="flex flex-wrap gap-1.5">
                            {companies.slice(0, 40).map(([c, n]) => (
                                <span key={c} className="flex items-center gap-1 text-xs text-text-secondary border border-border rounded-full px-2 py-0.5">
                                    <Building2 size={11} />{c}{n > 1 && <span className="text-text-primary font-semibold">{n}</span>}
                                </span>
                            ))}
                        </div>
                        <button onClick={() => setShowPostings(s => !s)} className="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary">
                            {showPostings ? <ChevronDown size={13} /> : <ChevronRight size={13} />} All {postings.length} postings
                        </button>
                        {showPostings && (
                            <div className="flex flex-col gap-1 max-h-96 overflow-y-auto custom-scrollbar">
                                {postings.map(p => (
                                    <a key={p.id} href={p.url.startsWith('http') ? p.url : undefined} target="_blank" rel="noreferrer" className="flex items-start gap-2 text-xs rounded-lg hover:bg-surface-hover px-2 py-1.5 -mx-2">
                                        <span className="flex-1 min-w-0">
                                            <span className="text-text-primary">{p.title}</span>
                                            <span className="text-text-secondary"> · {p.company} · {LEVEL_LABEL[p.level]}{p.aiRole ? ' · AI' : ''}</span>
                                        </span>
                                        {p.url.startsWith('http') && <ExternalLink size={11} className="text-text-secondary shrink-0 mt-0.5" />}
                                    </a>
                                ))}
                            </div>
                        )}
                    </Panel>
                </div>
            </div>
        </div>
    );
};
