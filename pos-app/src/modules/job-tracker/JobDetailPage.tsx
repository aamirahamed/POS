import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { format, formatDistanceToNow } from 'date-fns';
import {
    AlertTriangle, ArrowLeft, Briefcase, Building2, Calendar, CheckCircle2, ChevronDown, Clock, ExternalLink, FileText, Gauge,
    MapPin, MoreHorizontal, NotebookPen, OctagonX, ScrollText, Star, Trash2, Users, Wallet,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useJobTrackerStore } from '@/store/useJobTrackerStore';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DocsPanel } from './components/DocsPanel';
import { JobGaps } from './components/JobGaps';
import { PeoplePanel } from './components/PeoplePanel';
import { NextStepCard, JobTab } from './components/NextStepCard';
import { InsightCard, ScoreRing } from './components/JobVisuals';
import { FIELD, GLASS_CARD, PRIMARY } from './jobStyles';
import { QueueItem, loadContacts, loadQueue, requestQueue } from './outreach';
import { Job, JobActivity, JobStatus } from './types';

const STATUS_OPTIONS: { value: JobStatus; label: string; dot: string }[] = [
    { value: 'to_review', label: 'To review', dot: 'bg-fuchsia-300' },
    { value: 'wishlist', label: 'Wishlist', dot: 'bg-slate-300' },
    { value: 'applied', label: 'Applied', dot: 'bg-sky-400' },
    { value: 'interviewing', label: 'Interviewing', dot: 'bg-amber-400' },
    { value: 'offer', label: 'Offer', dot: 'bg-emerald-400' },
    { value: 'rejected', label: 'Rejected', dot: 'bg-red-400' },
    { value: 'no_reply', label: 'No reply', dot: 'bg-slate-500' },
    { value: 'archived', label: 'Archived', dot: 'bg-slate-600' },
    { value: 'unavailable', label: 'Unavailable', dot: 'bg-slate-700' },
];

const TABS: { id: JobTab; label: string; icon: typeof Gauge }[] = [
    { id: 'overview', label: 'Overview', icon: Gauge },
    { id: 'application', label: 'Application', icon: FileText },
    { id: 'people', label: 'People', icon: Users },
    { id: 'report', label: 'Report', icon: ScrollText },
    { id: 'ad', label: 'Job ad', icon: Briefcase },
    { id: 'notes', label: 'Notes', icon: NotebookPen },
];

const OPEN = ['requested', 'in_progress', 'waiting_on_you'];
const POLL_MS = 12000;

interface ReportSection { id: string; title: string; body: string }

// Splits a career-ops report into its "## " sections. The Machine Summary is
// shown as structured data and the archived JD has its own tab, so both are
// left out of the report body.
const splitReport = (md: string): { sections: ReportSection[]; jd?: string } => {
    const parts = md.split(/^## /m).slice(1);
    const sections: ReportSection[] = [];
    let jd: string | undefined;
    for (const part of parts) {
        const newline = part.indexOf('\n');
        const title = (newline === -1 ? part : part.slice(0, newline)).trim();
        const body = newline === -1 ? '' : part.slice(newline + 1).trim();
        if (/^machine summary/i.test(title)) continue;
        if (/^job description/i.test(title)) { jd = body; continue; }
        sections.push({ id: `section-${sections.length}`, title, body });
    }
    return { sections, jd };
};

const Markdown = ({ children, className }: { children: string; className?: string }) => (
    <div className={cn('prose prose-invert max-w-none text-slate-200 prose-p:leading-relaxed prose-headings:text-white prose-strong:text-white prose-li:my-0.5 prose-a:text-indigo-300 prose-table:text-sm prose-th:text-left prose-th:text-slate-200 prose-td:align-top prose-hr:border-white/10', className ?? 'prose-sm')}>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>
    </div>
);

const formatDate = (value?: string | null) => (value ? format(new Date(value), 'd MMM yyyy') : undefined);
const cap = (s?: string | null) => (s && s !== 'unknown' ? s.charAt(0).toUpperCase() + s.slice(1) : undefined);

const Chip = ({ icon: Icon, children }: { icon: typeof MapPin; children: React.ReactNode }) => (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-sm text-slate-200">
        <Icon className="h-3.5 w-3.5 text-slate-400" /> {children}
    </span>
);

const FactTile = ({ label, value }: { label: string; value?: string | null }) =>
    value ? (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-400">{label}</div>
            <div className="mt-1 text-sm text-white break-words">{value}</div>
        </div>
    ) : null;

const Empty = ({ icon: Icon, title, text }: { icon: typeof Gauge; title: string; text: string }) => (
    <div className={cn(GLASS_CARD, 'flex flex-col items-center gap-3 px-6 py-14 text-center')}>
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.06] ring-1 ring-white/10"><Icon className="h-5 w-5 text-slate-300" /></span>
        <div className="text-base font-medium text-white">{title}</div>
        <div className="max-w-md text-sm text-slate-300">{text}</div>
    </div>
);

export const JobDetailPage = () => {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const { updateJob, updateJobStatus, togglePriority, deleteJob } = useJobTrackerStore();
    const storeJob = useJobTrackerStore(s => s.jobs.find(j => j.id === id));

    const [job, setJob] = useState<Job | null>(null);
    const [activities, setActivities] = useState<JobActivity[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notes, setNotes] = useState('');
    const [savingNotes, setSavingNotes] = useState(false);
    const [planItem, setPlanItem] = useState<QueueItem | null>(null);
    const [people, setPeople] = useState(0);
    const [busy, setBusy] = useState(false);

    const tab = (TABS.some(t => t.id === params.get('tab')) ? params.get('tab') : 'overview') as JobTab;
    const setTab = useCallback((t: JobTab) => {
        setParams(p => { const next = new URLSearchParams(p); if (t === 'overview') next.delete('tab'); else next.set('tab', t); return next; }, { replace: true });
        document.getElementById('job-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, [setParams]);

    // The list view leaves out the report body, so the detail page loads the full row.
    useEffect(() => {
        if (!id) return;
        let cancelled = false;
        (async () => {
            setLoading(true);
            const [{ data, error: jobError }, { data: acts }] = await Promise.all([
                supabase.from('jobs').select('*').eq('id', id).single(),
                supabase.from('job_activities').select('*').eq('job_id', id).order('activity_date', { ascending: false }),
            ]);
            if (cancelled) return;
            if (jobError) setError(jobError.message);
            else {
                setJob(data as Job);
                setNotes((data as Job).notes ?? '');
            }
            setActivities((acts ?? []) as JobActivity[]);
            setLoading(false);
        })();
        return () => { cancelled = true; };
    }, [id]);

    // The plan run and the people found, for the Next step card and the People tab count.
    const loadProgress = useCallback(async (reloadJob = false) => {
        if (!id) return;
        const [items, contacts, fresh] = await Promise.all([
            loadQueue({ jobId: id }),
            loadContacts({ jobId: id }),
            reloadJob ? supabase.from('jobs').select('*').eq('id', id).single() : Promise.resolve(null),
        ]);
        setPlanItem(items.find(q => q.kind === 'create_plan') ?? null);
        setPeople(contacts.filter(c => c.status !== 'dismissed').length);
        if (fresh?.data) setJob(fresh.data as Job);
    }, [id]);

    useEffect(() => { loadProgress().catch(() => undefined); }, [loadProgress]);

    const planOpen = !!planItem && OPEN.includes(planItem.status);
    useEffect(() => {
        if (!planOpen) return;
        const timer = setInterval(() => { loadProgress(true).catch(() => undefined); }, POLL_MS);
        return () => clearInterval(timer);
    }, [planOpen, loadProgress]);

    // Keep status and priority in step with changes made through the store.
    const current = job ? { ...job, status: storeJob?.status ?? job.status, priority: storeJob?.priority ?? job.priority } : null;
    const report = useMemo(() => (job?.report_md ? splitReport(job.report_md) : null), [job?.report_md]);
    const evaluation = job?.evaluation ?? null;
    const jdText = job?.description || report?.jd;
    const handleDocsChange = useCallback((fields: Partial<Job>) => setJob(j => (j ? { ...j, ...fields } : j)), []);
    const handleDocsActivity = useCallback((content: string) => {
        const now = new Date().toISOString();
        setActivities(a => [{ id: `local-${Date.now()}`, job_id: id ?? '', user_id: '', type: 'note', content, activity_date: now, created_at: now }, ...a]);
    }, [id]);

    if (loading) return <div className="p-8 text-slate-300">Loading job…</div>;
    if (error || !current) {
        return (
            <div className="p-8 space-y-4">
                <Link to="/jobs" className="inline-flex items-center gap-2 text-sm text-slate-300 hover:text-white"><ArrowLeft className="h-4 w-4" /> Back to Job Tracker</Link>
                <div className="text-red-300">{error ?? 'Job not found.'}</div>
            </div>
        );
    }

    const statusConfig = STATUS_OPTIONS.find(s => s.value === current.status) ?? STATUS_OPTIONS[0];
    const hardStop = /FAIL|SKIP/i.test(current.fit_verdict ?? '');

    const handleStatus = async (status: JobStatus) => {
        setBusy(true);
        try {
            setJob(j => (j ? { ...j, status } : j));
            await updateJobStatus(current.id, status);
            const now = new Date().toISOString();
            setActivities(a => [{ id: `local-${Date.now()}`, job_id: current.id, user_id: current.user_id, type: 'status_change', content: `Moved to ${status}`, activity_date: now, created_at: now }, ...a]);
            if (status === 'applied') {
                const { data } = await supabase.from('jobs').select('applied_at').eq('id', current.id).single();
                if (data) setJob(j => (j ? { ...j, applied_at: data.applied_at } : j));
            }
        } finally {
            setBusy(false);
        }
    };

    const handleCreatePlan = async (ad?: string) => {
        setBusy(true);
        try {
            if (ad) {
                await updateJob(current.id, { description: ad });
                setJob(j => (j ? { ...j, description: ad } : j));
            }
            await requestQueue('create_plan', { jobId: current.id, companyId: current.company_id ?? undefined });
            await loadProgress();
        } finally {
            setBusy(false);
        }
    };

    const handlePriority = async () => {
        setJob(j => (j ? { ...j, priority: !current.priority } : j));
        await togglePriority(current.id);
    };

    const handleSaveNotes = async () => {
        setSavingNotes(true);
        try {
            await updateJob(current.id, { notes });
            setJob(j => (j ? { ...j, notes } : j));
        } finally {
            setSavingNotes(false);
        }
    };

    const handleDelete = async () => {
        if (!confirm('Delete this job?')) return;
        await deleteJob(current.id);
        navigate('/jobs');
    };

    const glassPanel = cn(GLASS_CARD, 'p-5 space-y-4');
    const counts: Partial<Record<JobTab, number | string>> = {
        people: people || undefined,
        report: report?.sections.length || undefined,
        notes: activities.length || undefined,
        application: current.docs_status === 'waiting_on_you' ? '!' : undefined,
    };

    return (
        <div className="h-full overflow-y-auto">
            <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
                {/* Hero */}
                <section className="relative overflow-hidden rounded-[28px] border border-white/[0.12] bg-gradient-to-br from-[#2a3650]/90 to-[#1e283c]/90 p-6 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.8)] sm:p-8">
                    <div aria-hidden className="pointer-events-none absolute -left-24 -top-32 h-72 w-72 rounded-full bg-indigo-500/20 blur-3xl" />
                    <div aria-hidden className="pointer-events-none absolute -bottom-40 -right-20 h-80 w-80 rounded-full bg-sky-500/10 blur-3xl" />

                    <div className="relative space-y-6">
                        <Link to="/jobs" className="inline-flex items-center gap-2 text-sm text-slate-300 transition-colors hover:text-white">
                            <ArrowLeft className="h-4 w-4" /> Job Tracker
                        </Link>

                        <div className="flex flex-col-reverse gap-6 md:flex-row md:items-start md:justify-between">
                            <div className="min-w-0 space-y-4">
                                <div className="space-y-1.5">
                                    <div className="flex items-center gap-2 text-base text-slate-200">
                                        <Building2 className="h-4 w-4 text-slate-400" /> {current.company}
                                    </div>
                                    <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">{current.role}</h1>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {current.location && <Chip icon={MapPin}>{current.location}</Chip>}
                                    {cap(current.work_mode) && <Chip icon={Briefcase}>{cap(current.work_mode)}</Chip>}
                                    {cap(current.employment_type) && <Chip icon={Clock}>{cap(current.employment_type)}</Chip>}
                                    {current.salary_range && <Chip icon={Wallet}>{current.salary_range}</Chip>}
                                    {current.posted_at && <Chip icon={Calendar}>Posted {formatDistanceToNow(new Date(current.posted_at), { addSuffix: true })}</Chip>}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <DropdownMenu>
                                        <DropdownMenuTrigger className="inline-flex h-10 items-center gap-2 rounded-full border border-white/15 bg-white/[0.08] px-4 text-sm font-medium text-white transition-colors hover:bg-white/[0.12]">
                                            <span className={cn('h-2 w-2 rounded-full', statusConfig.dot)} /> {statusConfig.label} <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="start">
                                            {STATUS_OPTIONS.map(s => (
                                                <DropdownMenuItem key={s.value} onClick={() => handleStatus(s.value)} className="gap-2">
                                                    <span className={cn('h-2 w-2 rounded-full', s.dot)} /> {s.label}
                                                </DropdownMenuItem>
                                            ))}
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                    <Button variant="ghost" size="icon" onClick={handlePriority} title={current.priority ? 'Remove priority' : 'Mark as priority'}
                                        className="h-10 w-10 rounded-full border border-white/15 bg-white/[0.08] hover:bg-white/[0.12]">
                                        <Star className={cn('h-4 w-4', current.priority ? 'fill-yellow-400 text-yellow-400' : 'text-slate-200')} />
                                    </Button>
                                    {current.url && (
                                        <Button asChild className="h-10 gap-2 rounded-full border border-white/15 bg-white/[0.08] px-4 text-white hover:bg-white/[0.12]">
                                            <a href={current.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /> Open posting</a>
                                        </Button>
                                    )}
                                    <DropdownMenu>
                                        <DropdownMenuTrigger className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] text-slate-200 hover:bg-white/[0.12]" aria-label="More">
                                            <MoreHorizontal className="h-4 w-4" />
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end">
                                            {current.report_path && <DropdownMenuItem onClick={() => navigator.clipboard.writeText(current.report_path!)}>Copy report file path</DropdownMenuItem>}
                                            {current.report_path && <DropdownMenuSeparator />}
                                            <DropdownMenuItem onClick={handleDelete} className="gap-2 text-red-300 focus:text-red-200"><Trash2 className="h-4 w-4" /> Delete job</DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </div>
                            </div>

                            {(current.fit_score != null || evaluation?.decision) && (
                                <div className="flex items-center gap-4 rounded-2xl border border-white/10 bg-black/15 p-4 md:flex-col md:items-center md:px-6 md:text-center">
                                    <ScoreRing score={current.fit_score} size="lg" />
                                    <div className="space-y-1">
                                        <div className={cn('text-sm font-semibold', hardStop ? 'text-red-300' : 'text-white')}>{evaluation?.decision ?? current.fit_verdict}</div>
                                        {current.archetype && <div className="max-w-[180px] text-xs text-slate-300">{current.archetype}</div>}
                                    </div>
                                </div>
                            )}
                        </div>

                        <NextStepCard
                            job={current} planItem={planItem} people={people} hasDescription={!!jdText} busy={busy}
                            onCreatePlan={handleCreatePlan} onTab={setTab} onStatus={handleStatus}
                        />
                    </div>
                </section>

                {/* Tabs */}
                <nav id="job-tabs" className="sticky top-0 z-20 -mx-1 scroll-mt-4 px-1 py-1" aria-label="Job sections">
                    <div className="flex gap-1 overflow-x-auto rounded-2xl border border-white/[0.12] bg-[#1e283c]/85 p-1.5 backdrop-blur-xl [scrollbar-width:none]">
                        {TABS.map(t => {
                            const active = tab === t.id;
                            const count = counts[t.id];
                            return (
                                <button
                                    key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={active ? 'page' : undefined}
                                    className={cn('flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all',
                                        active ? 'bg-gradient-to-br from-indigo-500/40 to-sky-500/20 text-white ring-1 ring-inset ring-indigo-300/40' : 'text-slate-300 hover:bg-white/[0.07] hover:text-white')}
                                >
                                    <t.icon className="h-4 w-4" /> {t.label}
                                    {count !== undefined && (
                                        <span className={cn('rounded-full px-1.5 text-[11px]', count === '!' ? 'bg-violet-400/30 text-violet-100' : 'bg-white/10 text-slate-200')}>{count}</span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </nav>

                {/* Overview */}
                {tab === 'overview' && (
                    evaluation || current.fit_notes ? (
                        <div className="space-y-4">
                            {(evaluation?.lead || current.fit_notes) && (
                                <div className={cn(GLASS_CARD, 'space-y-3 p-6')}>
                                    <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300">Why it fits</div>
                                    {evaluation?.lead && <Markdown className="prose-base">{evaluation.lead}</Markdown>}
                                    {current.fit_notes && <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-200">{current.fit_notes}</p>}
                                </div>
                            )}
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                <InsightCard title="Strengths" items={evaluation?.top_strengths} tone="emerald" icon={CheckCircle2} />
                                <InsightCard title="Gaps" items={evaluation?.soft_gaps} tone="amber" icon={AlertTriangle} />
                            </div>
                            <InsightCard title="Hard stops" items={evaluation?.hard_stops} tone="red" icon={OctagonX} />
                            <div className={cn(GLASS_CARD, 'space-y-3 p-5')}>
                                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300">Key facts</div>
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                    <FactTile label="CV to use" value={current.cv_pick} />
                                    <FactTile label="Role type" value={current.archetype} />
                                    <FactTile label="Posting legitimacy" value={evaluation?.legitimacy} />
                                    <FactTile label="Risk level" value={evaluation?.risk_level} />
                                    <FactTile label="Via" value={evaluation?.via} />
                                    <FactTile label="Work authorisation" value={evaluation?.work_auth} />
                                    <FactTile label="Salary" value={current.salary_range || 'Not stated'} />
                                    <FactTile label="Source" value={current.source} />
                                    <FactTile label="Added" value={formatDate(current.created_at)} />
                                    <FactTile label="Evaluated" value={evaluation?.date ? formatDate(evaluation.date) : formatDate(current.fit_updated_at)} />
                                </div>
                            </div>
                        </div>
                    ) : (
                        <Empty icon={Gauge} title="Not evaluated yet" text="Create a plan above and Claude evaluates the role: fit score, strengths, gaps and anything that rules it out." />
                    )
                )}

                {/* Application */}
                {tab === 'application' && (
                    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
                        <DocsPanel job={current} onChange={handleDocsChange} onActivity={handleDocsActivity} className={glassPanel} />
                        <JobGaps jobId={current.id} className={cn(GLASS_CARD, 'space-y-3 p-5')} />
                    </div>
                )}

                {/* People */}
                {tab === 'people' && <PeoplePanel companyId={current.company_id} jobId={current.id} companyName={current.company} className={glassPanel} />}

                {/* Report */}
                {tab === 'report' && (
                    report && report.sections.length > 0 ? (
                        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
                            <aside className={cn(GLASS_CARD, 'hidden p-2 lg:sticky lg:top-24 lg:block')}>
                                {report.sections.map(s => (
                                    <button key={s.id} type="button" onClick={() => document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                                        className="block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-white">
                                        {s.title}
                                    </button>
                                ))}
                            </aside>
                            <div className="min-w-0 space-y-4">
                                {report.sections.map(s => (
                                    <section key={s.id} id={s.id} className={cn(GLASS_CARD, 'scroll-mt-24 space-y-3 p-6')}>
                                        <h2 className="text-lg font-semibold text-white">{s.title}</h2>
                                        <Markdown>{s.body}</Markdown>
                                    </section>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <Empty icon={ScrollText} title="No report yet" text={current.fit_score != null ? 'This role only had a first-pass triage. Create a plan to run the full career-ops evaluation.' : 'Create a plan and the full career-ops report appears here.'} />
                    )
                )}

                {/* Job ad */}
                {tab === 'ad' && (
                    jdText ? (
                        <div className={cn(GLASS_CARD, 'mx-auto max-w-3xl space-y-4 p-6 sm:p-8')}>
                            <Markdown className="prose-base">{jdText}</Markdown>
                            {current.url && (
                                <Button asChild className={cn(PRIMARY, 'h-10')}>
                                    <a href={current.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /> Open the original posting</a>
                                </Button>
                            )}
                        </div>
                    ) : (
                        <Empty icon={Briefcase} title="No job ad saved" text="Paste the ad when you create a plan, and it's kept here." />
                    )
                )}

                {/* Notes and activity */}
                {tab === 'notes' && (
                    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
                        <div className={cn(GLASS_CARD, 'space-y-3 p-5')}>
                            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300">Your notes</div>
                            <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={8} placeholder="Your notes on this role…" className={cn(FIELD, 'rounded-2xl p-4 leading-relaxed')} />
                            <Button onClick={handleSaveNotes} disabled={savingNotes || notes === (job?.notes ?? '')} className={cn(PRIMARY, 'h-10')}>
                                {savingNotes ? 'Saving…' : 'Save notes'}
                            </Button>
                        </div>
                        <div className={cn(GLASS_CARD, 'space-y-4 p-5')}>
                            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300">Activity</div>
                            {activities.length === 0 ? <p className="text-sm text-slate-300">Nothing yet.</p> : (
                                <ol className="relative space-y-4 border-l border-white/10 pl-5">
                                    {activities.map(a => (
                                        <li key={a.id} className="relative">
                                            <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full bg-indigo-300 ring-4 ring-[#243044]" />
                                            <div className="text-sm text-white">{a.content}</div>
                                            <div className="text-xs text-slate-400">{formatDate(a.activity_date)}</div>
                                        </li>
                                    ))}
                                </ol>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};
