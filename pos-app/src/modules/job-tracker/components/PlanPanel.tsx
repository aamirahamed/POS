import { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { CheckCircle2, Circle, Loader2, Rocket, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Job } from '../types';
import { QueueItem, cancelQueueItem, loadContacts, loadQueue, requestQueue } from '../outreach';

// One button for the whole application kit. "Create plan" queues a create_plan
// item; the worker on Aamir's Mac runs Claude Code headless to evaluate the
// role (career-ops), find the people to reach, and write the CV and cover
// letter plan, which he approves in the CV panel below.

const OPEN = ['requested', 'in_progress', 'waiting_on_you'];
const POLL_MS = 15000;
const ago = (v: string) => formatDistanceToNow(new Date(v), { addSuffix: true });

interface PlanPanelProps {
    job: Job;
    hasDescription: boolean;
    onJobChange: (fields: Partial<Job>) => void;
}

export const PlanPanel = ({ job, hasDescription, onJobChange }: PlanPanelProps) => {
    const [item, setItem] = useState<QueueItem | null>(null);
    const [people, setPeople] = useState(0);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [pasting, setPasting] = useState(false);
    const [ad, setAd] = useState('');

    const load = useCallback(async () => {
        try {
            const [items, contacts] = await Promise.all([loadQueue({ jobId: job.id }), loadContacts({ jobId: job.id })]);
            setItem(items.find(q => q.kind === 'create_plan') ?? null);
            setPeople(contacts.filter(c => c.status !== 'dismissed').length);
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }, [job.id]);

    useEffect(() => { load(); }, [load]);

    const open = !!item && OPEN.includes(item.status);

    // While the plan runs, reload the job too, so the report and the CV plan appear without a refresh.
    useEffect(() => {
        if (!open) return;
        const timer = setInterval(async () => {
            await load();
            const { data } = await supabase.from('jobs').select('*').eq('id', job.id).single();
            if (data) onJobChange(data as Job);
        }, POLL_MS);
        return () => clearInterval(timer);
    }, [open, load, job.id, onJobChange]);

    const start = async () => {
        setBusy(true);
        setError(null);
        try {
            if (!hasDescription) {
                if (!ad.trim()) { setPasting(true); return; }
                const { error: saveError } = await supabase.from('jobs').update({ description: ad.trim() }).eq('id', job.id);
                if (saveError) throw saveError;
                onJobChange({ description: ad.trim() });
                setPasting(false);
            }
            await requestQueue('create_plan', { jobId: job.id, companyId: job.company_id ?? undefined });
            await load();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };

    const steps = [
        { label: 'Evaluation', done: !!job.report_path || !!job.report_md },
        { label: 'People to reach', done: people > 0 },
        { label: 'CV and cover letter plan', done: !!job.docs_plan || ['waiting_on_you', 'approved', 'in_progress', 'ready'].includes(job.docs_status ?? '') },
    ];

    if (loading) return null;

    return (
        <div className="rounded-2xl border border-white/5 bg-surface-elevated p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Rocket className="h-4 w-4 text-sky-400" /> Application plan
            </div>

            {!item && (
                <>
                    <p className="text-sm text-muted-foreground">Claude evaluates the role, finds the people to reach and writes a CV and cover letter plan for you to approve.</p>
                    {(pasting || !hasDescription) && (
                        <Textarea value={ad} onChange={e => setAd(e.target.value)} rows={5} placeholder="Paste the job ad here (this role has no description yet)" className="text-sm" />
                    )}
                    <Button size="sm" onClick={start} disabled={busy || (!hasDescription && !ad.trim())} className="w-full gap-1.5">
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />} Create plan
                    </Button>
                </>
            )}

            {item && (
                <>
                    <ul className="space-y-1.5">
                        {steps.map((s, i) => {
                            const running = open && !s.done && steps.slice(0, i).every(p => p.done);
                            return (
                                <li key={s.label} className="flex items-center gap-2 text-sm">
                                    {s.done ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : running ? <Loader2 className="h-4 w-4 animate-spin text-blue-300" /> : <Circle className="h-4 w-4 text-zinc-600" />}
                                    <span className={s.done ? 'text-foreground' : 'text-muted-foreground'}>{s.label}</span>
                                </li>
                            );
                        })}
                    </ul>
                    <p className={`text-xs ${item.status === 'failed' ? 'text-red-300' : 'text-muted-foreground'}`}>
                        {item.status === 'requested' && <>Queued {ago(item.requested_at)}. Starts within a minute while your Mac is on.</>}
                        {item.status === 'in_progress' && <>{item.message ?? 'Claude is working on it.'} Takes about 10 to 20 minutes.</>}
                        {item.status === 'waiting_on_you' && <>{item.message ?? 'Claude needs you in Claude Code.'}</>}
                        {item.status === 'ready' && <>Done {ago(item.updated_at)}. {item.message}</>}
                        {item.status === 'failed' && <>Stopped: {item.message ?? 'no reason given'}</>}
                    </p>
                    <div className="flex gap-2">
                        {item.status === 'requested' && (
                            <Button size="sm" variant="ghost" onClick={async () => { await cancelQueueItem(item.id); load(); }} className="h-7 gap-1 text-muted-foreground"><X className="h-3.5 w-3.5" /> Cancel</Button>
                        )}
                        {(item.status === 'ready' || item.status === 'failed') && (
                            <Button size="sm" variant="ghost" onClick={start} disabled={busy} className="h-7 text-muted-foreground">Run again</Button>
                        )}
                    </div>
                </>
            )}

            {error && <p className="text-xs text-red-300">{error}</p>}
        </div>
    );
};
