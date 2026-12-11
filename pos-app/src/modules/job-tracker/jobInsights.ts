import { Job, JobStatus } from './types';

// Pure numbers and next steps for the Job Tracker page (tested in jobInsights.test.ts).

const DAY = 86_400_000;
export const daysSince = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / DAY));

// ---------- status groups (the list's quick filter) ----------

export type StatusGroup = 'active' | 'to_review' | 'to_apply' | 'applied' | 'interviewing' | 'closed';

const GROUP_STATUSES: Record<StatusGroup, JobStatus[]> = {
    active: ['wishlist', 'applied', 'interviewing', 'offer'],
    to_review: ['to_review'],
    to_apply: ['wishlist'],
    applied: ['applied'],
    interviewing: ['interviewing', 'offer'],
    closed: ['rejected', 'no_reply', 'archived', 'unavailable'],
};

export const STATUS_GROUPS: { id: StatusGroup; label: string }[] = [
    { id: 'active', label: 'Active' },
    { id: 'to_review', label: 'To review' },
    { id: 'to_apply', label: 'To apply' },
    { id: 'applied', label: 'Applied' },
    { id: 'interviewing', label: 'Interviews' },
    { id: 'closed', label: 'Closed' },
];

export const inGroup = (job: Job, group: StatusGroup) => GROUP_STATUSES[group].includes(job.status);

// ---------- next step per job ----------

export type StepTone = 'violet' | 'emerald' | 'sky' | 'amber' | 'red' | 'slate';
export interface NextStep { label: string; tone: StepTone; tab?: string }

const SKIP = /FAIL|SKIP/i;

export const nextStep = (job: Job, now: number): NextStep | null => {
    const docs = job.docs_status;
    if (docs === 'waiting_on_you') return { label: 'Approve CV plan', tone: 'violet', tab: 'application' };
    if (docs === 'failed') return { label: 'CV build stopped', tone: 'red', tab: 'application' };
    if (docs === 'requested' || docs === 'approved' || docs === 'in_progress') return { label: 'Claude is working', tone: 'sky', tab: 'application' };

    if (job.status === 'to_review') return { label: 'Review role', tone: 'violet' };
    if (job.status === 'wishlist') {
        if (docs === 'ready') return { label: 'Apply now', tone: 'emerald' };
        if (SKIP.test(job.fit_verdict ?? '')) return { label: 'Suggested skip', tone: 'slate' };
        if (!job.report_path) return { label: 'Create plan', tone: 'slate' };
        return { label: 'Build CV', tone: 'slate', tab: 'application' };
    }
    if (job.status === 'applied') {
        if (!job.applied_at) return { label: 'Waiting', tone: 'slate' };
        const days = daysSince(job.applied_at, now);
        return days >= 7
            ? { label: `Follow up · ${days}d`, tone: 'amber', tab: 'people' }
            : { label: days === 0 ? 'Applied today' : `Applied ${days}d ago`, tone: 'slate' };
    }
    if (job.status === 'interviewing') return { label: 'Prepare', tone: 'violet', tab: 'report' };
    if (job.status === 'offer') return { label: 'Offer', tone: 'emerald' };
    return null;
};

// What needs Aamir, most urgent first.
const URGENCY: StepTone[] = ['red', 'violet', 'emerald', 'amber'];
export const needsYou = (jobs: Job[], now: number) =>
    jobs
        .filter(j => !['unavailable', 'archived', 'rejected', 'no_reply'].includes(j.status))
        .map(job => ({ job, step: nextStep(job, now) }))
        .filter((x): x is { job: Job; step: NextStep } => !!x.step && URGENCY.includes(x.step.tone))
        .sort((a, b) => URGENCY.indexOf(a.step.tone) - URGENCY.indexOf(b.step.tone));

export const inProgress = (jobs: Job[]) => jobs.filter(j => ['requested', 'approved', 'in_progress'].includes(j.docs_status ?? '')).length;

// ---------- pipeline numbers ----------

const EVER_APPLIED: JobStatus[] = ['applied', 'interviewing', 'offer', 'rejected', 'no_reply'];
export const everApplied = (job: Job) => EVER_APPLIED.includes(job.status) || (!!job.applied_at && job.status !== 'wishlist');

export const funnel = (jobs: Job[]) => {
    const toApply = jobs.filter(j => j.status === 'wishlist').length;
    const applied = jobs.filter(everApplied).length;
    const interviews = jobs.filter(j => j.status === 'interviewing' || j.status === 'offer').length;
    const offers = jobs.filter(j => j.status === 'offer').length;
    return { toApply, applied, interviews, offers, responseRate: applied > 0 ? interviews / applied : null };
};

/** Applications in each of the last `weeks` 7-day windows, oldest first (the last one is this week). */
export const weeklyApplications = (jobs: Job[], now: number, weeks = 8) => {
    const counts = new Array<number>(weeks).fill(0);
    for (const job of jobs) {
        if (!job.applied_at || !everApplied(job)) continue;
        const ago = Math.floor((now - new Date(job.applied_at).getTime()) / (7 * DAY));
        if (ago >= 0 && ago < weeks) counts[weeks - 1 - ago] += 1;
    }
    return counts;
};

export const waitingOnReplies = (jobs: Job[], now: number) => {
    const waiting = jobs.filter(j => j.status === 'applied');
    const oldest = waiting.reduce<number | null>((max, j) => {
        if (!j.applied_at) return max;
        const d = daysSince(j.applied_at, now);
        return max === null || d > max ? d : max;
    }, null);
    return { count: waiting.length, oldestDays: oldest };
};
