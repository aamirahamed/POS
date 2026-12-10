import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bell, CheckCircle2, ChevronRight, Loader2, Send, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { Job } from '../types';
import { WEEKLY_GOAL } from '../outreachUtils';
import { GLASS_CARD, PRIMARY } from '../jobStyles';
import { NextStep, StepTone, funnel, inProgress, needsYou, waitingOnReplies, weeklyApplications } from '../jobInsights';

// The top of the Job Tracker: the numbers that matter, and a Needs you bell.

const CARD_LABEL = 'text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300';

const TONE_STYLES: Record<StepTone, { pill: string; dot: string }> = {
    violet: { pill: 'bg-violet-400/15 text-violet-100 ring-violet-300/30', dot: 'bg-violet-400' },
    emerald: { pill: 'bg-emerald-400/15 text-emerald-100 ring-emerald-300/30', dot: 'bg-emerald-400' },
    sky: { pill: 'bg-sky-400/15 text-sky-100 ring-sky-300/30', dot: 'bg-sky-400' },
    amber: { pill: 'bg-amber-400/15 text-amber-100 ring-amber-300/30', dot: 'bg-amber-400' },
    red: { pill: 'bg-red-400/15 text-red-100 ring-red-300/30', dot: 'bg-red-400' },
    slate: { pill: 'bg-white/[0.06] text-slate-200 ring-white/10', dot: 'bg-slate-400' },
};

export const StepPill = ({ step }: { step: NextStep }) => (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1', TONE_STYLES[step.tone].pill)}>
        {step.tone === 'sky' ? <Loader2 className="h-3 w-3 animate-spin" /> : <span className={cn('h-1.5 w-1.5 rounded-full', TONE_STYLES[step.tone].dot)} />}
        {step.label}
    </span>
);

const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)}%`);

export const TrackerInsights = ({ jobs, sentWeek, now }: { jobs: Job[]; sentWeek: number | null; now: number }) => {
    const f = funnel(jobs);
    const weeks = weeklyApplications(jobs, now, 8);
    const thisWeek = weeks[weeks.length - 1];
    const maxWeek = Math.max(1, ...weeks);
    const waiting = waitingOnReplies(jobs, now);
    const sent = sentWeek ?? 0;
    const ring = Math.min(1, sent / WEEKLY_GOAL);
    const r = 30;
    const c = 2 * Math.PI * r;

    const stages = [
        { label: 'To apply', value: f.toApply, bar: 'bg-slate-300' },
        { label: 'Applied', value: f.applied, bar: 'bg-sky-400' },
        { label: 'Interviews', value: f.interviews, bar: 'bg-violet-400' },
        { label: 'Offers', value: f.offers, bar: 'bg-emerald-400' },
    ];
    const total = Math.max(1, stages.reduce((s, x) => s + x.value, 0));

    return (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {/* Pipeline */}
            <div className={cn(GLASS_CARD, 'space-y-5 p-6 md:col-span-2')}>
                <div className="flex items-center justify-between">
                    <span className={CARD_LABEL}>Pipeline</span>
                    <span className="text-sm text-slate-300">Response rate <span className="font-semibold text-white">{pct(f.responseRate)}</span></span>
                </div>
                <div className="grid grid-cols-4 gap-2">
                    {stages.map((s, i) => (
                        <div key={s.label} className="relative">
                            <div className="text-3xl font-semibold tabular-nums text-white">{s.value}</div>
                            <div className="mt-1 flex items-center gap-1.5 text-sm text-slate-300"><span className={cn('h-2 w-2 rounded-full', s.bar)} /> {s.label}</div>
                            {i < stages.length - 1 && <ChevronRight className="absolute right-1 top-2.5 hidden h-4 w-4 text-slate-500 sm:block" />}
                        </div>
                    ))}
                </div>
                <div className="flex h-2 overflow-hidden rounded-full bg-white/[0.06]">
                    {stages.map(s => s.value > 0 && <div key={s.label} className={s.bar} style={{ width: `${(s.value / total) * 100}%` }} />)}
                </div>
                <div className="text-sm text-slate-300">
                    {waiting.count > 0
                        ? <><span className="font-medium text-white">{waiting.count}</span> waiting on a reply{waiting.oldestDays !== null ? <>, the oldest for <span className="font-medium text-white">{waiting.oldestDays} days</span></> : ''}.</>
                        : 'No applications waiting on a reply.'}
                </div>
            </div>

            {/* Applications per week */}
            <div className={cn(GLASS_CARD, 'flex flex-col justify-between gap-4 p-6')}>
                <div className="flex items-center justify-between">
                    <span className={CARD_LABEL}>Applied this week</span>
                    <Send className="h-4 w-4 text-sky-300" />
                </div>
                <div className="flex items-end justify-between gap-4">
                    <div>
                        <div className="text-4xl font-semibold tabular-nums text-white">{thisWeek}</div>
                        <div className="mt-1 text-sm text-slate-300">{weeks.reduce((a, b) => a + b, 0)} in 8 weeks</div>
                    </div>
                    <div className="flex h-14 items-end gap-1" aria-label="Applications per week, last 8 weeks">
                        {weeks.map((w, i) => (
                            <div key={i} title={`${w} ${i === weeks.length - 1 ? 'this week' : `${weeks.length - 1 - i} weeks ago`}`}
                                className={cn('w-2.5 rounded-sm', i === weeks.length - 1 ? 'bg-gradient-to-t from-sky-500 to-indigo-300' : 'bg-white/20')}
                                style={{ height: `${Math.max(8, (w / maxWeek) * 100)}%` }} />
                        ))}
                    </div>
                </div>
            </div>

            {/* Outreach goal */}
            <div className={cn(GLASS_CARD, 'flex items-center gap-5 p-6')}>
                <div className="relative h-20 w-20 shrink-0">
                    <svg viewBox="0 0 72 72" className="h-full w-full -rotate-90">
                        <circle cx="36" cy="36" r={r} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="6" />
                        <circle cx="36" cy="36" r={r} fill="none" stroke={ring >= 1 ? '#34d399' : '#38bdf8'} strokeWidth="6" strokeLinecap="round"
                            strokeDasharray={c} strokeDashoffset={c * (1 - ring)} style={{ transition: 'stroke-dashoffset 900ms ease-out' }} />
                    </svg>
                    <div className="absolute inset-0 flex items-center justify-center text-lg font-semibold tabular-nums text-white">{sentWeek ?? '–'}</div>
                </div>
                <div className="space-y-1">
                    <span className={CARD_LABEL}>Outreach this week</span>
                    <div className="text-sm text-slate-300">{sent >= WEEKLY_GOAL ? 'Goal reached.' : <><span className="font-medium text-white">{WEEKLY_GOAL - sent}</span> more messages to reach {WEEKLY_GOAL}.</>}</div>
                </div>
            </div>
        </div>
    );
};

const CTA: Partial<Record<StepTone, string>> = { red: 'Fix', violet: 'Review', emerald: 'Apply', amber: 'Follow up' };

/** A bell in the header: what needs Aamir now, each with its action. */
export const NeedsYouButton = ({ jobs, now }: { jobs: Job[]; now: number }) => {
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const items = needsYou(jobs, now);
    const working = inProgress(jobs);
    const go = (job: Job, step: NextStep) => { setOpen(false); navigate(`/jobs/${job.id}${step.tab ? `?tab=${step.tab}` : ''}`); };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                className={cn('relative flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors',
                    items.length ? 'border-violet-300/40 bg-violet-500/20 text-white hover:bg-violet-500/30' : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.1]')}
                aria-label={items.length ? `${items.length} things need you` : 'Nothing needs you'}
            >
                <Bell className="h-4 w-4" />
                <span className="hidden sm:inline">Needs you</span>
                {items.length > 0 && (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-violet-400 px-1.5 text-xs font-bold text-slate-950">{items.length}</span>
                )}
                {items.length > 0 && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-ping rounded-full bg-violet-400/70" aria-hidden />}
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={10} className="w-[min(92vw,420px)] overflow-hidden rounded-2xl border-white/15 bg-[#243044]/95 p-0 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl">
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <Sparkles className="h-4 w-4 text-violet-300" /> Needs you
                        {items.length > 0 && <span className="rounded-full bg-violet-400/25 px-2 text-xs text-violet-100">{items.length}</span>}
                    </div>
                    {working > 0 && <span className="flex items-center gap-1.5 text-xs text-slate-300"><Loader2 className="h-3 w-3 animate-spin text-sky-300" /> Claude is on {working}</span>}
                </div>
                {items.length === 0 ? (
                    <div className="flex items-center gap-2 px-4 py-6 text-sm text-slate-200"><CheckCircle2 className="h-4 w-4 text-emerald-300" /> You're all caught up.</div>
                ) : (
                    <ul className="max-h-[60vh] divide-y divide-white/[0.06] overflow-y-auto">
                        {items.map(({ job, step }) => (
                            <li key={job.id} className="flex items-center gap-3 px-4 py-3">
                                <div className="min-w-0 flex-1 space-y-1">
                                    <StepPill step={step} />
                                    <div className="truncate text-sm text-white">{job.role}</div>
                                    <div className="truncate text-xs text-slate-400">{job.company}</div>
                                </div>
                                <Button size="sm" onClick={() => go(job, step)} className={cn(PRIMARY, 'h-9 shrink-0 px-4 text-sm')}>
                                    {CTA[step.tone] ?? 'Open'} <ArrowRight className="h-3.5 w-3.5" />
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}
            </PopoverContent>
        </Popover>
    );
};
