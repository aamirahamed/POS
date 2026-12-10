import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
    AlertTriangle, ArrowRight, Briefcase, Building2, CheckCircle2, Clock, ExternalLink, FileText, Gauge, Link2, Loader2, PartyPopper, Send, Undo2,
    OctagonX, Rocket, Sparkles, Users, Wand2, X,
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { useJobTrackerStore } from '@/store/useJobTrackerStore';
import { Job } from '../types';
import { QueueItem, loadContacts, loadQueue, requestQueue } from '../outreach';
import { guessJobBasics, jobUrlKey, normaliseJobUrl, sourceFromUrl } from '../addJobUtils';
import { DocsPanel } from './DocsPanel';
import { PeoplePanel } from './PeoplePanel';

// "Add a job": paste the ad and its link, press Create plan, and follow the
// worker as it evaluates the role, finds people and writes the CV plan.
// Closing the dialog doesn't stop anything; the job page shows the same state.

type Step = 'details' | 'evaluation' | 'plan' | 'people';
type StepState = 'todo' | 'running' | 'done' | 'needs_you' | 'failed';

const POLL_MS = 8000;
const MIN_AD = 200;
const OPEN = ['requested', 'in_progress', 'waiting_on_you'];
const EMPTY_FORM = { url: '', ad: '', company: '', role: '' };

const STEPS: { id: Step; label: string; icon: typeof Briefcase }[] = [
    { id: 'details', label: 'The role', icon: Briefcase },
    { id: 'evaluation', label: 'Evaluation', icon: Gauge },
    { id: 'plan', label: 'CV plan', icon: FileText },
    { id: 'people', label: 'People', icon: Users },
];

// ---------- shared styling ----------

const GLASS_CARD = 'rounded-2xl border border-white/[0.12] bg-white/[0.06] backdrop-blur-xl shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]';
const FIELD = 'rounded-xl border-white/15 bg-white/[0.07] text-[15px] text-white placeholder:text-slate-400 transition-all hover:border-white/25 focus-visible:border-indigo-400/60 focus-visible:ring-4 focus-visible:ring-indigo-500/15 focus-visible:ring-offset-0';
const LABEL = 'text-xs font-semibold uppercase tracking-[0.1em] text-slate-200';
const PRIMARY = 'h-11 rounded-full px-6 gap-2 bg-gradient-to-r from-indigo-500 via-indigo-500 to-sky-500 text-white font-medium shadow-lg shadow-indigo-500/25 hover:shadow-indigo-500/40 hover:brightness-110 hover:-translate-y-px transition-all disabled:opacity-40 disabled:shadow-none disabled:translate-y-0';
const SECONDARY = 'h-10 rounded-full px-5 gap-1.5 border border-white/15 bg-white/[0.08] text-white hover:bg-white/[0.08] hover:text-white';

interface AddJobDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

const StepBadge = ({ state, index, active }: { state: StepState; index: number; active: boolean }) => {
    const base = 'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold transition-all';
    if (state === 'done') return <span className={cn(base, 'bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/30')}><CheckCircle2 className="h-3.5 w-3.5" /></span>;
    if (state === 'running') return <span className={cn(base, 'bg-sky-400/15 text-sky-300 ring-1 ring-sky-400/30')}><Loader2 className="h-3.5 w-3.5 animate-spin" /></span>;
    if (state === 'needs_you') return <span className={cn(base, 'bg-violet-400/20 text-violet-200 ring-1 ring-violet-400/50 shadow-[0_0_12px_rgba(167,139,250,0.5)]')}>!</span>;
    if (state === 'failed') return <span className={cn(base, 'bg-red-400/15 text-red-300 ring-1 ring-red-400/30')}><OctagonX className="h-3.5 w-3.5" /></span>;
    return <span className={cn(base, active ? 'bg-indigo-400/20 text-indigo-100 ring-1 ring-indigo-400/40' : 'bg-white/10 text-slate-200 ring-1 ring-white/20')}>{index + 1}</span>;
};

/** Circular fit score, coloured by how strong the match is. */
const ScoreRing = ({ score }: { score: number | null | undefined }) => {
    const value = score != null ? Number(score) : null;
    const pct = value != null ? Math.max(0, Math.min(1, value / 5)) : 0;
    const r = 34;
    const c = 2 * Math.PI * r;
    const tone = value == null ? '#52525b' : value >= 4 ? '#34d399' : value >= 3 ? '#fbbf24' : '#f87171';
    return (
        <div className="relative h-24 w-24 shrink-0">
            <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90">
                <circle cx="40" cy="40" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
                <circle cx="40" cy="40" r={r} fill="none" stroke={tone} strokeWidth="6" strokeLinecap="round"
                    strokeDasharray={c} strokeDashoffset={c * (1 - pct)} style={{ transition: 'stroke-dashoffset 900ms ease-out', filter: `drop-shadow(0 0 6px ${tone}80)` }} />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-semibold text-white leading-none">{value != null ? value.toFixed(1) : '–'}</span>
                <span className="text-[11px] uppercase tracking-wider text-slate-300 mt-1">of 5</span>
            </div>
        </div>
    );
};

const InsightCard = ({ title, items, tone, icon: Icon }: { title: string; items?: string[]; tone: 'emerald' | 'amber' | 'red'; icon: typeof CheckCircle2 }) => {
    if (!items || items.length === 0) return null;
    const styles = {
        emerald: 'border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-300',
        amber: 'border-amber-400/25 bg-amber-400/[0.08] text-amber-300',
        red: 'border-red-400/20 bg-red-400/[0.06] text-red-300',
    }[tone];
    return (
        <div className={cn('rounded-2xl border p-4 space-y-2.5', styles)}>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em]"><Icon className="h-3.5 w-3.5" /> {title}</div>
            <ul className="space-y-2">
                {items.slice(0, 4).map(i => (
                    <li key={i} className="flex gap-2 text-sm leading-snug text-slate-100"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-current opacity-70" /><span>{i}</span></li>
                ))}
            </ul>
        </div>
    );
};

/** The three things Claude does, as a vertical timeline. */
const Timeline = ({ items }: { items: { label: string; detail: string; state: StepState }[] }) => (
    <ol className="relative space-y-5">
        {items.map((it, i) => (
            <li key={it.label} className="relative flex gap-4">
                {i < items.length - 1 && (
                    <span className={cn('absolute left-[11px] top-7 h-[calc(100%-4px)] w-px', it.state === 'done' ? 'bg-gradient-to-b from-emerald-400/50 to-white/10' : 'bg-white/15')} />
                )}
                <StepBadge state={it.state} index={i} active={it.state === 'running'} />
                <div className="min-w-0 pt-0.5">
                    <div className={cn('text-sm font-medium', it.state === 'todo' ? 'text-slate-400' : 'text-white')}>{it.label}</div>
                    <div className="text-[13px] text-slate-300 mt-0.5">{it.detail}</div>
                </div>
            </li>
        ))}
    </ol>
);

export const AddJobDialog = ({ open, onOpenChange }: AddJobDialogProps) => {
    const navigate = useNavigate();
    const updateJobStatus = useJobTrackerStore(s => s.updateJobStatus);
    const [step, setStep] = useState<Step>('details');
    const [form, setForm] = useState(EMPTY_FORM);
    const [touched, setTouched] = useState({ company: false, role: false });
    const [duplicate, setDuplicate] = useState<Job | null>(null);
    const [job, setJob] = useState<Job | null>(null);
    const [planItem, setPlanItem] = useState<QueueItem | null>(null);
    const [people, setPeople] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [now, setNow] = useState(() => Date.now());

    const url = normaliseJobUrl(form.url);

    // Start fresh each time the dialog closes; the job carries on in the background.
    useEffect(() => {
        if (open) return;
        const t = setTimeout(() => {
            setStep('details'); setForm(EMPTY_FORM); setTouched({ company: false, role: false });
            setDuplicate(null); setJob(null); setPlanItem(null); setPeople(0); setError(null);
        }, 200);
        return () => clearTimeout(t);
    }, [open]);

    // Pre-fill company and role from the ad and link until he edits them.
    useEffect(() => {
        const guess = guessJobBasics(form.ad, url ?? '');
        setForm(f => ({
            ...f,
            company: touched.company ? f.company : guess.company,
            role: touched.role ? f.role : guess.role,
        }));
    }, [form.ad, url, touched.company, touched.role]);

    // Same posting already in the tracker?
    useEffect(() => {
        if (!url || job) { setDuplicate(null); return; }
        const t = setTimeout(async () => {
            const { data } = await supabase.from('jobs').select('*').eq('url', url).limit(1);
            let found = (data?.[0] as Job | undefined) ?? null;
            const key = jobUrlKey(url);
            if (!found && key) {
                const { data: similar } = await supabase.from('jobs').select('*').ilike('url', `%${key}%`).limit(1);
                found = (similar?.[0] as Job | undefined) ?? null;
            }
            setDuplicate(found);
        }, 400);
        return () => clearTimeout(t);
    }, [url, job]);

    const refresh = useCallback(async (id: string) => {
        const [{ data }, items, contacts] = await Promise.all([
            supabase.from('jobs').select('*').eq('id', id).single(),
            loadQueue({ jobId: id }),
            loadContacts({ jobId: id }),
        ]);
        if (data) {
            setJob(data as Job);
            useJobTrackerStore.setState(s => ({ jobs: s.jobs.map(j => (j.id === id ? { ...j, ...(data as Job) } : j)) }));
        }
        setPlanItem(items.find(q => q.kind === 'create_plan') ?? null);
        setPeople(contacts.filter(c => c.status !== 'dismissed').length);
        setNow(Date.now());
    }, []);

    const planOpen = !!planItem && OPEN.includes(planItem.status);
    const docsOpen = ['requested', 'in_progress', 'approved'].includes(job?.docs_status ?? '');
    const jobId = job?.id;

    useEffect(() => {
        if (!open || !jobId || (!planOpen && !docsOpen)) return;
        const timer = setInterval(() => refresh(jobId), POLL_MS);
        return () => clearInterval(timer);
    }, [open, jobId, planOpen, docsOpen, refresh]);

    const insertJob = async () => {
        if (!url) throw new Error('Add the link to the posting');
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) throw new Error('Not signed in');
        const { data, error: insertError } = await supabase.from('jobs').insert({
            user_id: user.id,
            company: form.company.trim(),
            role: form.role.trim(),
            url,
            description: form.ad.trim(),
            source: sourceFromUrl(url),
            status: 'wishlist',
            priority: false,
        }).select('*').single();
        if (insertError) throw insertError;
        const created = data as Job;
        useJobTrackerStore.setState(s => ({ jobs: [created, ...s.jobs] }));
        return created;
    };

    const startPlan = async (target: Job) => {
        await requestQueue('create_plan', { jobId: target.id, companyId: target.company_id ?? undefined });
        setJob(target);
        setStep('evaluation');
        await refresh(target.id);
    };

    const run = async (fn: () => Promise<void>) => {
        setBusy(true);
        setError(null);
        try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
    };

    const adLength = form.ad.trim().length;
    const valid = !!url && adLength >= MIN_AD && !!form.company.trim() && !!form.role.trim() && !duplicate;
    const autoFilled = form.ad.length > 0 && (!touched.company || !touched.role) && !!(form.company || form.role);

    // ---------- step states ----------
    const evaluated = !!job && (!!job.report_md || !!job.report_path);
    const hardStop = /FAIL|SKIP/i.test(job?.fit_verdict ?? '');
    const planReady = !!job?.docs_plan || ['waiting_on_you', 'approved', 'in_progress', 'ready'].includes(job?.docs_status ?? '');
    const planFailed = planItem?.status === 'failed';

    const states: Record<Step, StepState> = {
        details: job ? 'done' : 'todo',
        evaluation: !job ? 'todo' : evaluated ? 'done' : planFailed ? 'failed' : planOpen ? 'running' : 'todo',
        people: !job ? 'todo' : people > 0 ? 'done' : planOpen && evaluated ? 'running' : 'todo',
        plan: !job ? 'todo'
            : job.docs_status === 'waiting_on_you' ? 'needs_you'
            : job.docs_status === 'ready' ? 'done'
            : job.docs_status === 'failed' ? 'failed'
            : docsOpen || (planOpen && evaluated && people > 0) ? 'running' : planReady ? 'done' : 'todo',
    };
    const progress = !job ? 0.08 : [states.evaluation, states.people, states.plan].filter(s => s === 'done' || s === 'needs_you').length / 3 * 0.92 + 0.08;

    const stalled = planItem?.status === 'requested' && now - new Date(planItem.requested_at).getTime() > 120_000;

    const timeline = [
        { label: 'Evaluate the role', detail: evaluated ? `Scored ${job?.fit_score != null ? Number(job.fit_score).toFixed(1) : '?'} / 5` : 'career-ops reads the ad against your profile', state: states.evaluation },
        { label: 'Find people to reach', detail: people > 0 ? `${people} ${people === 1 ? 'person' : 'people'} suggested` : 'Hiring manager, recruiter and peers, from public pages', state: states.people },
        { label: 'Write the CV plan', detail: planReady ? 'Ready for your approval' : 'Angle, bullets and cover letter page 1', state: states.plan },
    ];

    const glassPanel = cn(GLASS_CARD, 'p-5 space-y-4');

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-3xl gap-0 overflow-hidden rounded-[28px] sm:rounded-[28px] border border-white/15 bg-gradient-to-b from-[#2a3650]/95 to-[#1e283c]/95 p-0 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.85)] backdrop-blur-2xl">
                {/* Ambient glows behind the glass */}
                <div aria-hidden className="pointer-events-none absolute -top-32 -left-24 h-72 w-72 rounded-full bg-indigo-500/20 blur-3xl" />
                <div aria-hidden className="pointer-events-none absolute -bottom-40 -right-24 h-80 w-80 rounded-full bg-sky-500/15 blur-3xl" />
                <div aria-hidden className="pointer-events-none absolute inset-0 rounded-[28px] ring-1 ring-inset ring-white/[0.08]" />

                <div className="relative max-h-[88vh] overflow-y-auto">
                    {/* Header */}
                    <div className="px-7 pt-7 pb-5">
                        <DialogHeader className="space-y-0">
                            <div className="flex items-start gap-4">
                                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-sky-500 shadow-lg shadow-indigo-500/30 ring-1 ring-white/20">
                                    {job ? <Building2 className="h-5 w-5 text-white" /> : <Rocket className="h-5 w-5 text-white" />}
                                </div>
                                <div className="min-w-0 pr-8">
                                    <DialogTitle className="text-xl font-semibold tracking-tight text-white truncate">
                                        {job ? job.role : 'Add a job'}
                                    </DialogTitle>
                                    <DialogDescription className="mt-1 text-[15px] text-slate-300">
                                        {job ? <><span className="text-white">{job.company}</span> · Claude carries on if you close this.</>
                                            : 'Paste the link and the ad. Claude does the rest.'}
                                    </DialogDescription>
                                </div>
                            </div>
                        </DialogHeader>

                        {/* Stepper */}
                        <nav className="mt-6 rounded-2xl border border-white/[0.12] bg-black/15 p-1.5" aria-label="Steps">
                            <div className="grid grid-cols-4 gap-1">
                                {STEPS.map((s, i) => {
                                    const enabled = s.id === 'details' ? !job : !!job;
                                    const active = step === s.id;
                                    return (
                                        <button
                                            key={s.id}
                                            type="button"
                                            onClick={() => enabled && setStep(s.id)}
                                            disabled={!enabled}
                                            aria-current={active ? 'step' : undefined}
                                            className={cn(
                                                'flex items-center justify-center gap-2 rounded-xl px-2 py-2.5 text-sm font-medium transition-all duration-200',
                                                active ? 'bg-gradient-to-br from-indigo-500/40 to-sky-500/20 text-white ring-1 ring-inset ring-indigo-300/40 shadow-[0_8px_24px_-12px_rgba(99,102,241,0.8)]' : 'text-slate-300',
                                                enabled && !active && 'hover:bg-white/[0.07] hover:text-white',
                                                !enabled && !active && 'cursor-default',
                                            )}
                                        >
                                            <StepBadge state={states[s.id]} index={i} active={active} />
                                            <span className="hidden sm:inline">{s.label}</span>
                                            {s.id === 'people' && people > 0 && <span className="rounded-full bg-white/10 px-1.5 text-[10px] text-zinc-300">{people}</span>}
                                        </button>
                                    );
                                })}
                            </div>
                            <div className="mx-1.5 mt-1.5 h-[3px] overflow-hidden rounded-full bg-white/10">
                                <div className="h-full rounded-full bg-gradient-to-r from-indigo-400 via-sky-400 to-emerald-400 transition-[width] duration-700 ease-out" style={{ width: `${progress * 100}%` }} />
                            </div>
                        </nav>
                    </div>

                    <div className="px-7 pb-7 space-y-5">
                        {/* 1. The role */}
                        {step === 'details' && !job && (
                            <form
                                className="space-y-5"
                                onSubmit={e => { e.preventDefault(); if (valid) run(async () => { await startPlan(await insertJob()); }); }}
                            >
                                <div className="space-y-2">
                                    <label htmlFor="job-url" className={LABEL}>Link to the posting</label>
                                    <div className="relative">
                                        <Link2 className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                                        <Input id="job-url" value={form.url} onChange={e => setForm(f => ({ ...f, url: e.target.value }))} placeholder="https://www.linkedin.com/jobs/view/…" className={cn(FIELD, 'h-12 pl-11 pr-28')} autoFocus />
                                        {url && (
                                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-white">
                                                {sourceFromUrl(url)}
                                            </span>
                                        )}
                                    </div>
                                    {form.url && !url && <p className="text-sm text-amber-300">That doesn't look like a link.</p>}
                                </div>

                                {duplicate && (
                                    <div className="flex flex-col gap-3 rounded-2xl border border-amber-400/20 bg-gradient-to-br from-amber-400/[0.08] to-transparent p-4 sm:flex-row sm:items-center">
                                        <AlertTriangle className="h-5 w-5 shrink-0 text-amber-300" />
                                        <p className="flex-1 text-sm text-amber-50">
                                            Already in your tracker: <span className="font-medium">{duplicate.role}</span> at {duplicate.company} <span className="text-amber-200/70">({duplicate.status})</span>
                                        </p>
                                        <div className="flex gap-2">
                                            <Button type="button" size="sm" variant="ghost" onClick={() => { onOpenChange(false); navigate(`/jobs/${duplicate.id}`); }} className={cn(SECONDARY, 'h-9')}>
                                                <ExternalLink className="h-3.5 w-3.5" /> Open it
                                            </Button>
                                            {!duplicate.report_path && (
                                                <Button type="button" size="sm" onClick={() => run(() => startPlan(duplicate))} disabled={busy} className={cn(PRIMARY, 'h-9 px-4')}>
                                                    <Rocket className="h-3.5 w-3.5" /> Create plan for it
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                )}

                                <div className="space-y-2">
                                    <div className="flex items-baseline justify-between">
                                        <label htmlFor="job-ad" className={LABEL}>The job ad</label>
                                        {adLength > 0 && (
                                            <span className={cn('text-xs tabular-nums', adLength < MIN_AD ? 'text-amber-300' : 'text-slate-400')}>
                                                {adLength < MIN_AD ? 'Paste the whole ad' : `${adLength.toLocaleString()} characters`}
                                            </span>
                                        )}
                                    </div>
                                    <Textarea id="job-ad" value={form.ad} onChange={e => setForm(f => ({ ...f, ad: e.target.value }))} rows={6} placeholder="Paste the whole ad: title, company, responsibilities and requirements." className={cn(FIELD, 'min-h-[150px] max-h-[40vh] rounded-2xl p-4 leading-relaxed resize-y')} />
                                </div>

                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                    {([['company', 'Company', Building2], ['role', 'Role', Briefcase]] as const).map(([key, label, Icon]) => (
                                        <div key={key} className="space-y-2">
                                            <div className="flex items-center justify-between">
                                                <label htmlFor={`job-${key}`} className={LABEL}>{label}</label>
                                                {!touched[key] && form[key] && <span className="flex items-center gap-1 text-xs font-medium text-indigo-200"><Wand2 className="h-3 w-3" /> From the ad</span>}
                                            </div>
                                            <div className="relative">
                                                <Icon className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                                                <Input
                                                    id={`job-${key}`} value={form[key]} placeholder="From the ad" className={cn(FIELD, 'h-11 pl-11')}
                                                    onChange={e => { setTouched(t => ({ ...t, [key]: true })); setForm(f => ({ ...f, [key]: e.target.value })); }}
                                                />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                {autoFilled && <p className="-mt-2 text-sm text-slate-400">Filled in from the ad. Fix them if they're wrong.</p>}

                                {/* What happens next */}
                                <div className={cn(GLASS_CARD, 'p-4')}>
                                    <div className="mb-3 flex items-center justify-between">
                                        <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.1em] text-slate-200"><Sparkles className="h-3.5 w-3.5 text-indigo-300" /> What Create plan does</span>
                                        <span className="flex items-center gap-1 text-xs text-slate-300"><Clock className="h-3 w-3" /> about 10 minutes</span>
                                    </div>
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                        {[
                                            { icon: Gauge, title: 'Evaluates', text: 'Fit score, strengths and gaps' },
                                            { icon: Users, title: 'Finds people', text: 'Hiring manager, recruiter, peers' },
                                            { icon: FileText, title: 'Plans your CV', text: 'For you to approve, then built' },
                                        ].map(({ icon: Icon, title, text }) => (
                                            <div key={title} className="flex items-start gap-3 rounded-xl bg-white/[0.05] p-3">
                                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-400/15 ring-1 ring-indigo-300/30"><Icon className="h-4 w-4 text-indigo-200" /></span>
                                                <div>
                                                    <div className="text-sm font-medium text-white">{title}</div>
                                                    <div className="text-[13px] text-slate-300">{text}</div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div className="flex flex-col-reverse items-stretch gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                                    <Button
                                        type="button" variant="ghost" disabled={!valid || busy} className="rounded-full text-slate-300 hover:bg-white/[0.07] hover:text-white"
                                        onClick={() => run(async () => { const created = await insertJob(); onOpenChange(false); navigate(`/jobs/${created.id}`); })}
                                    >
                                        Save without a plan
                                    </Button>
                                    <Button type="submit" disabled={!valid || busy} className={PRIMARY}>
                                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />} Create plan
                                    </Button>
                                </div>
                            </form>
                        )}

                        {/* 2. Evaluation */}
                        {step === 'evaluation' && job && (
                            <div className="space-y-4">
                                {!evaluated && (
                                    <div className={cn(GLASS_CARD, 'relative overflow-hidden p-6')}>
                                        {!planFailed && <div aria-hidden className="absolute inset-x-0 top-0 h-px animate-pulse bg-gradient-to-r from-transparent via-sky-400/70 to-transparent" />}
                                        <div className="grid gap-6 sm:grid-cols-[1fr_auto]">
                                            <Timeline items={timeline} />
                                            <div className="hidden sm:flex flex-col items-center justify-center gap-2 rounded-2xl bg-white/[0.05] px-6 text-center">
                                                {planFailed ? <OctagonX className="h-7 w-7 text-red-300" /> : <Loader2 className="h-7 w-7 animate-spin text-sky-300" />}
                                                <span className="text-sm text-slate-300 max-w-[140px]">{planFailed ? 'Stopped' : planItem?.status === 'requested' ? 'Queued' : 'Working'}</span>
                                            </div>
                                        </div>
                                        <div className="mt-5 border-t border-white/10 pt-4 text-[15px] text-slate-200">
                                            {planItem?.status === 'requested' && 'Queued. Claude starts within a minute while your Mac is on.'}
                                            {planItem?.status === 'in_progress' && (planItem.message ?? 'Claude is reading the ad.')}
                                            {planItem?.status === 'waiting_on_you' && (planItem.message ?? 'Claude needs you in Claude Code.')}
                                            {planFailed && <span className="text-red-300">Stopped: {planItem?.message ?? 'no reason given'}</span>}
                                            {!planItem && 'Starting…'}
                                        </div>
                                        {stalled && (
                                            <p className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-xs text-amber-200">
                                                Nothing has started yet. Is the worker running? In <span className="font-mono">~/POS/pos-app</span> run <span className="font-mono">node worker/job-worker.mjs --once</span>.
                                            </p>
                                        )}
                                        {planFailed && <Button onClick={() => run(() => startPlan(job))} disabled={busy} className={cn(PRIMARY, 'mt-4 h-10')}>Try again</Button>}
                                    </div>
                                )}

                                {evaluated && (
                                    <>
                                        <div className={cn(GLASS_CARD, 'p-6')}>
                                            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                                                <ScoreRing score={job.fit_score} />
                                                <div className="min-w-0 flex-1 space-y-2">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <span className={cn('rounded-full px-3 py-1 text-xs font-semibold ring-1',
                                                            hardStop ? 'bg-red-400/10 text-red-200 ring-red-400/30' : 'bg-white/[0.06] text-white ring-white/15')}>
                                                            {job.evaluation?.decision ?? job.fit_verdict ?? 'Evaluated'}
                                                        </span>
                                                        {job.archetype && <span className="rounded-full bg-indigo-400/10 px-3 py-1 text-xs text-indigo-200 ring-1 ring-indigo-400/20">{job.archetype}</span>}
                                                        {job.cv_pick && <span className="rounded-full bg-white/[0.04] px-3 py-1 text-xs text-zinc-300 ring-1 ring-white/10">CV: {job.cv_pick}</span>}
                                                    </div>
                                                    {job.evaluation?.lead && (
                                                        <div className="prose prose-sm prose-invert max-w-none text-slate-200 prose-p:my-1 prose-p:leading-relaxed prose-strong:text-white">
                                                            <ReactMarkdown remarkPlugins={[remarkGfm]}>{job.evaluation.lead}</ReactMarkdown>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                                            <InsightCard title="Strengths" items={job.evaluation?.top_strengths} tone="emerald" icon={CheckCircle2} />
                                            <InsightCard title="Gaps" items={job.evaluation?.soft_gaps} tone="amber" icon={AlertTriangle} />
                                        </div>
                                        <InsightCard title="Hard stops" items={job.evaluation?.hard_stops} tone="red" icon={OctagonX} />
                                        {hardStop && (
                                            <p className="rounded-2xl border border-red-400/20 bg-red-400/[0.06] p-4 text-sm text-red-100">
                                                Claude suggests skipping this one, so it didn't write a CV plan. You can still ask for one from the job page.
                                            </p>
                                        )}
                                        {!hardStop && (
                                            <div className={cn(GLASS_CARD, 'flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between')}>
                                                {planReady ? (
                                                    <>
                                                        <span className="flex items-center gap-2 text-[15px] text-white"><span className="h-2 w-2 rounded-full bg-violet-400 shadow-[0_0_10px_rgba(167,139,250,0.8)]" /> Your CV plan is ready to review.</span>
                                                        <Button onClick={() => setStep('plan')} className={cn(PRIMARY, 'h-10')}>Review the CV plan <ArrowRight className="h-4 w-4" /></Button>
                                                    </>
                                                ) : (
                                                    <span className="flex items-center gap-2 text-[15px] text-slate-200"><Loader2 className="h-4 w-4 animate-spin text-sky-300" /> {planItem?.message ?? 'Finding people and writing the CV plan…'}</span>
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        )}

                        {/* 3. CV plan */}
                        {step === 'plan' && job && (
                            planReady || !planOpen
                                ? <DocsPanel job={job} onChange={fields => setJob(j => (j ? { ...j, ...fields } : j))} className={glassPanel} />
                                : (
                                    <div className={cn(GLASS_CARD, 'flex items-center gap-4 p-6')}>
                                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-400/10 ring-1 ring-indigo-400/20"><FileText className="h-5 w-5 text-indigo-300" /></span>
                                        <div>
                                            <div className="text-sm font-medium text-white">The plan is on its way</div>
                                            <div className="text-sm text-slate-300">Claude writes it after the evaluation and the people search. It appears here for you to approve.</div>
                                        </div>
                                    </div>
                                )
                        )}

                        {/* 4. People, and the last thing to do: apply */}
                        {step === 'people' && job && (
                            <>
                                {job.company_id
                                    ? <PeoplePanel companyId={job.company_id} jobId={job.id} companyName={job.company} className={glassPanel} />
                                    : <div className={cn(GLASS_CARD, 'flex items-center gap-2 p-5 text-sm text-slate-300')}><Users className="h-4 w-4" /> People appear once the job is linked to a company.</div>}

                                {job.status === 'wishlist' ? (
                                    <div className="flex flex-col gap-4 rounded-2xl border border-emerald-400/25 bg-gradient-to-br from-emerald-400/[0.12] via-emerald-400/[0.04] to-transparent p-5 sm:flex-row sm:items-center">
                                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-400/15 ring-1 ring-emerald-300/30"><Send className="h-5 w-5 text-emerald-200" /></span>
                                        <div className="flex-1">
                                            <div className="text-[15px] font-medium text-white">Sent your application?</div>
                                            <div className="text-sm text-slate-300">
                                                {job.docs_status === 'ready'
                                                    ? 'Mark it as applied. It moves to Applied and the follow-up clock starts.'
                                                    : 'Your CV and cover letter aren\'t built yet. Mark it once you\'ve applied.'}
                                            </div>
                                        </div>
                                        <Button
                                            onClick={() => run(async () => { await updateJobStatus(job.id, 'applied'); await refresh(job.id); })}
                                            disabled={busy}
                                            className="h-11 gap-2 rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 px-6 font-medium text-white shadow-lg shadow-emerald-500/25 transition-all hover:-translate-y-px hover:brightness-110"
                                        >
                                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Mark as applied
                                        </Button>
                                    </div>
                                ) : job.status === 'applied' ? (
                                    <div className="flex items-center gap-4 rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.08] p-5">
                                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-400/20 ring-1 ring-emerald-300/40"><PartyPopper className="h-5 w-5 text-emerald-200" /></span>
                                        <div className="flex-1">
                                            <div className="text-[15px] font-medium text-white">Applied{job.applied_at ? ` on ${format(new Date(job.applied_at), 'd MMM')}` : ''}</div>
                                            <div className="text-sm text-slate-300">Good luck. It's in your Applied column now.</div>
                                        </div>
                                        <Button
                                            variant="ghost" disabled={busy}
                                            onClick={() => run(async () => { await updateJobStatus(job.id, 'wishlist'); await refresh(job.id); })}
                                            className="rounded-full gap-1.5 text-slate-300 hover:bg-white/[0.07] hover:text-white"
                                        >
                                            <Undo2 className="h-4 w-4" /> Undo
                                        </Button>
                                    </div>
                                ) : null}
                            </>
                        )}

                        {error && (
                            <div className="flex items-start gap-2 rounded-2xl border border-red-400/20 bg-red-400/[0.06] p-3 text-sm text-red-200">
                                <X className="mt-0.5 h-4 w-4 shrink-0" /> {error}
                            </div>
                        )}
                    </div>

                    {job && (
                        <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-white/10 bg-[#1e283c]/90 px-7 py-4 backdrop-blur-xl">
                            <Button variant="ghost" onClick={() => onOpenChange(false)} className="rounded-full text-slate-300 hover:bg-white/[0.07] hover:text-white">Close</Button>
                            <Button variant="ghost" onClick={() => { onOpenChange(false); navigate(`/jobs/${job.id}`); }} className={SECONDARY}>
                                <ExternalLink className="h-4 w-4" /> Open job page
                            </Button>
                        </div>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
};
