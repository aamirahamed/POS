import { useEffect, useState } from 'react';
import { addDays, differenceInCalendarDays, format } from 'date-fns';
import {
    ArrowRight, CheckCircle2, Circle, ExternalLink, FileText, Gauge, Inbox, Loader2, MessageSquare, OctagonX, PartyPopper, Rocket,
    Sparkles, ThumbsDown, ThumbsUp, Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { Job, JobStatus } from '../types';
import { QueueItem } from '../outreach';
import { FIELD, PRIMARY, SECONDARY, SUCCESS } from '../jobStyles';

// The one thing to do next on a job, worked out from where it stands:
// plan it, approve the CV plan, apply, follow up, prepare for the interview.

export type JobTab = 'overview' | 'application' | 'people' | 'report' | 'ad' | 'notes';

const OPEN = ['requested', 'in_progress', 'waiting_on_you'];

type Tone = 'indigo' | 'violet' | 'sky' | 'emerald' | 'amber' | 'red';
const TONES: Record<Tone, { ring: string; icon: string; glow: string }> = {
    indigo: { ring: 'border-indigo-300/25', icon: 'bg-indigo-400/15 text-indigo-200 ring-indigo-300/30', glow: 'from-indigo-500/[0.14]' },
    violet: { ring: 'border-violet-300/35', icon: 'bg-violet-400/20 text-violet-100 ring-violet-300/40', glow: 'from-violet-500/[0.18]' },
    sky: { ring: 'border-sky-300/25', icon: 'bg-sky-400/15 text-sky-200 ring-sky-300/30', glow: 'from-sky-500/[0.12]' },
    emerald: { ring: 'border-emerald-300/30', icon: 'bg-emerald-400/15 text-emerald-200 ring-emerald-300/30', glow: 'from-emerald-500/[0.14]' },
    amber: { ring: 'border-amber-300/30', icon: 'bg-amber-400/15 text-amber-200 ring-amber-300/30', glow: 'from-amber-500/[0.12]' },
    red: { ring: 'border-red-300/30', icon: 'bg-red-400/15 text-red-200 ring-red-300/30', glow: 'from-red-500/[0.12]' },
};

interface NextStepCardProps {
    job: Job;
    planItem: QueueItem | null;
    people: number;
    hasDescription: boolean;
    busy: boolean;
    onCreatePlan: (ad?: string) => void;
    onTab: (tab: JobTab) => void;
    onStatus: (status: JobStatus) => void;
}

const Shell = ({ tone, icon: Icon, spin, title, text, children }: {
    tone: Tone; icon: typeof Rocket; spin?: boolean; title: string; text?: React.ReactNode; children?: React.ReactNode;
}) => (
    <div className={cn('relative overflow-hidden rounded-2xl border bg-gradient-to-r to-transparent p-5', TONES[tone].ring, TONES[tone].glow)}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ring-1', TONES[tone].icon)}>
                <Icon className={cn('h-5 w-5', spin && 'animate-spin')} />
            </span>
            <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300">Next step</div>
                <div className="text-lg font-semibold text-white">{title}</div>
                {text && <div className="mt-0.5 text-sm text-slate-300">{text}</div>}
            </div>
            {children && <div className="flex flex-wrap gap-2 sm:justify-end">{children}</div>}
        </div>
    </div>
);

export const NextStepCard = ({ job, planItem, people, hasDescription, busy, onCreatePlan, onTab, onStatus }: NextStepCardProps) => {
    const [ad, setAd] = useState('');
    const [now, setNow] = useState(() => Date.now());
    const evaluated = !!job.report_md || !!job.report_path;
    const planOpen = !!planItem && OPEN.includes(planItem.status);

    // A clock for "nothing has started yet" while a plan waits in the queue.
    useEffect(() => {
        if (!planOpen) return;
        const timer = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(timer);
    }, [planOpen]);
    const hardStop = /FAIL|SKIP/i.test(job.fit_verdict ?? '');
    const docs = job.docs_status ?? null;
    const go = (tab: JobTab, label: string) => (
        <Button onClick={() => onTab(tab)} className={cn(PRIMARY, 'h-10')}>{label} <ArrowRight className="h-4 w-4" /></Button>
    );

    // 1. Claude is working on the plan.
    if (planOpen) {
        const planReady = !!job.docs_plan || ['waiting_on_you', 'approved', 'in_progress', 'ready'].includes(docs ?? '');
        const steps = [
            { label: 'Evaluation', done: evaluated, icon: Gauge },
            { label: 'People', done: people > 0, icon: Users },
            { label: 'CV plan', done: planReady, icon: FileText },
        ];
        const stalled = planItem.status === 'requested' && now - new Date(planItem.requested_at).getTime() > 120_000;
        return (
            <Shell tone="sky" icon={Loader2} spin title="Claude is preparing your plan"
                text={stalled ? 'Nothing has started yet. Is the worker running on your Mac?' : planItem.status === 'requested' ? 'Queued. It starts within a minute while your Mac is on.' : (planItem.message ?? 'About 10 minutes in all.')}>
                <div className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/15 p-1">
                    {steps.map((s, i) => {
                        const running = !s.done && steps.slice(0, i).every(p => p.done);
                        return (
                            <span key={s.label} className={cn('flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium', s.done ? 'bg-emerald-400/15 text-emerald-200' : running ? 'bg-sky-400/15 text-sky-100' : 'text-slate-400')}>
                                {s.done ? <CheckCircle2 className="h-3.5 w-3.5" /> : running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Circle className="h-3.5 w-3.5" />}
                                {s.label}
                            </span>
                        );
                    })}
                </div>
            </Shell>
        );
    }

    // 2. Found by Claude: Aamir qualifies it (Wishlist) before any plan, or passes on it.
    if (job.status === 'to_review') {
        return (
            <Shell tone="violet" icon={Inbox} title="Review this role" text="Claude found it for you. Qualify it if you like it, then create a plan.">
                {job.url && <Button asChild className={SECONDARY}><a href={job.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /> Open posting</a></Button>}
                <Button onClick={() => onStatus('archived')} disabled={busy} className={SECONDARY}><ThumbsDown className="h-4 w-4" /> Pass</Button>
                <Button onClick={() => onStatus('wishlist')} disabled={busy} className={cn(PRIMARY, 'h-10')}><ThumbsUp className="h-4 w-4" /> Qualify</Button>
            </Shell>
        );
    }

    // 3. Not evaluated yet: create the plan (paste the ad first if there's none).
    if (!evaluated) {
        const failed = planItem?.status === 'failed';
        return (
            <Shell tone={failed ? 'red' : 'indigo'} icon={failed ? OctagonX : Rocket}
                title={failed ? 'Create plan stopped' : 'Create a plan for this role'}
                text={failed ? planItem?.message ?? 'No reason given.' : 'Claude evaluates the role, finds people to reach and writes a CV plan for you to approve.'}>
                <div className="flex w-full flex-col gap-2 sm:w-auto">
                    {!hasDescription && (
                        <Textarea value={ad} onChange={e => setAd(e.target.value)} rows={3} placeholder="Paste the job ad first" className={cn(FIELD, 'min-w-[260px] text-sm')} />
                    )}
                    <Button onClick={() => onCreatePlan(ad.trim() || undefined)} disabled={busy || (!hasDescription && !ad.trim())} className={cn(PRIMARY, 'h-10')}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />} {failed ? 'Try again' : 'Create plan'}
                    </Button>
                </div>
            </Shell>
        );
    }

    // 4. CV and cover letter states.
    if (docs === 'waiting_on_you') {
        return <Shell tone="violet" icon={FileText} title={job.docs_plan ? 'Approve your CV plan' : 'Claude has a question for you'} text={job.docs_plan ? 'Read the plan, then approve it or ask for changes.' : 'Answer it in Claude Code.'}>{go('application', job.docs_plan ? 'Review the plan' : 'Open')}</Shell>;
    }
    if (docs === 'requested' || docs === 'approved' || docs === 'in_progress') {
        return <Shell tone="sky" icon={Loader2} spin title={docs === 'requested' ? 'Claude is writing your CV plan' : 'Claude is building your CV and cover letter'} text="You'll get a notification when it's ready." />;
    }
    if (docs === 'failed') {
        return <Shell tone="red" icon={OctagonX} title="The CV build stopped" text="See what went wrong and try again.">{go('application', 'Open')}</Shell>;
    }

    // 5. Where the application stands.
    if (job.status === 'wishlist') {
        if (hardStop && docs !== 'ready') {
            return (
                <Shell tone="amber" icon={OctagonX} title="Claude suggests skipping this role" text="See the hard stops in the overview. You can still build a CV if you disagree.">
                    <Button onClick={() => onTab('overview')} className={cn(SECONDARY)}>See why</Button>
                    <Button onClick={() => onStatus('archived')} disabled={busy} className={cn(SECONDARY)}>Archive it</Button>
                </Shell>
            );
        }
        if (docs === 'ready') {
            return (
                <Shell tone="emerald" icon={Sparkles} title="Ready to apply" text="Your CV and cover letter are built. Apply, then mark it here.">
                    {job.url && <Button asChild className={SECONDARY}><a href={job.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /> Open posting</a></Button>}
                    <Button onClick={() => onStatus('applied')} disabled={busy} className={cn(SUCCESS, 'h-10')}><CheckCircle2 className="h-4 w-4" /> Mark as applied</Button>
                </Shell>
            );
        }
        return <Shell tone="indigo" icon={FileText} title="Build your CV and cover letter" text="Claude writes a plan for you to approve, then builds both.">{go('application', 'Start')}</Shell>;
    }

    if (job.status === 'applied') {
        const applied = job.applied_at ? new Date(job.applied_at) : null;
        const days = applied ? differenceInCalendarDays(now, applied) : null;
        const followUp = applied ? addDays(applied, 7) : null;
        return (
            <Shell tone="sky" icon={MessageSquare}
                title={followUp && followUp.getTime() > now ? `Follow up around ${format(followUp, 'd MMM')}` : 'Time to follow up'}
                text={`${days != null ? `Applied ${days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`}. ` : ''}${people > 0 ? 'Reach out to the people you found while you wait.' : 'Find people to reach while you wait.'}`}>
                {go('people', 'People')}
            </Shell>
        );
    }

    if (job.status === 'interviewing') {
        return <Shell tone="violet" icon={Users} title="Prepare for your interview" text="Your interview stories and the gaps to address are in the report.">{go('report', 'Open the report')}</Shell>;
    }

    if (job.status === 'offer') {
        return <Shell tone="emerald" icon={PartyPopper} title="You have an offer" text="Congratulations. Record the details in your notes." />;
    }

    return null;
};
