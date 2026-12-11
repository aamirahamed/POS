import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { Briefcase, Building2, ChevronDown, Loader2, MessageSquareReply, PenLine, Sparkles, UserPlus, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useJobTrackerStore } from '@/store/useJobTrackerStore';
import { ContactCard } from './ContactCard';
import {
    ContactKind, KIND_LABEL, NetworkContact, QueueItem, STATUS_LABEL, addNetworkContact, currentDraft, loadCompanyNames, loadNetwork,
    loadQueue, requestQueue, updateContact,
} from '../outreach';
import { HintTone, NETWORK_STAGES, NetworkStage, initials, melbourneToday, networkNumbers, networkState } from '../networkUtils';
import { FIELD, GLASS_CARD, LABEL, PRIMARY, SECONDARY } from '../jobStyles';

// Networking: every person in the job search, with or without a job. Recruiters,
// hiring managers and potential referrers are tracked here; Claude (career-ops,
// or any MCP client) can add them too. Messages are drafted by Claude on the Mac
// and sent by Aamir himself, from the same card as on a job page.

const OPEN = ['requested', 'in_progress', 'waiting_on_you'];
const POLL_MS = 15_000;

const KIND_TONE: Record<ContactKind, string> = {
    recruiter: 'bg-sky-400/20 text-sky-100 ring-sky-300/30',
    hiring_manager: 'bg-violet-400/20 text-violet-100 ring-violet-300/30',
    referrer: 'bg-emerald-400/20 text-emerald-100 ring-emerald-300/30',
    mutual: 'bg-amber-400/20 text-amber-100 ring-amber-300/30',
    peer: 'bg-indigo-400/20 text-indigo-100 ring-indigo-300/30',
    other: 'bg-slate-400/20 text-slate-100 ring-slate-300/30',
};
const HINT_TONE: Record<HintTone, string> = {
    violet: 'bg-violet-400/15 text-violet-100 ring-violet-300/30',
    emerald: 'bg-emerald-400/15 text-emerald-100 ring-emerald-300/30',
    amber: 'bg-amber-400/15 text-amber-100 ring-amber-300/30',
    sky: 'bg-sky-400/15 text-sky-100 ring-sky-300/30',
    slate: 'bg-white/[0.06] text-slate-300 ring-white/10',
};
// The order kinds appear in the filter
const KIND_ORDER: ContactKind[] = ['recruiter', 'hiring_manager', 'referrer', 'mutual', 'peer', 'other'];
const STAGE_ORDER: NetworkStage[] = ['act', 'waiting', 'replied', 'closed'];

const chip = (active: boolean) => cn('shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 transition-colors',
    active ? 'bg-indigo-500/25 text-white ring-indigo-300/40' : 'text-slate-200 ring-white/15 hover:bg-white/[0.07]');

interface NetworkingViewProps {
    searchQuery: string;
    addOpen: boolean;
    onAddOpenChange: (open: boolean) => void;
}

export const NetworkingView = ({ searchQuery, addOpen, onAddOpenChange }: NetworkingViewProps) => {
    const [contacts, setContacts] = useState<NetworkContact[]>([]);
    const [queue, setQueue] = useState<QueueItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [kind, setKind] = useState<ContactKind | 'all'>('all');
    const [stage, setStage] = useState<NetworkStage | 'all'>('act');
    const [openId, setOpenId] = useState<string | null>(null);
    const today = melbourneToday();

    const load = useCallback(async () => {
        try {
            const [people, items] = await Promise.all([loadNetwork(), loadQueue({})]);
            setContacts(people);
            setQueue(items.filter(q => q.contact_id));
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    // Poll while Claude is drafting for someone, so the draft appears on its own.
    const drafting = contacts.some(c => networkState(c, today).hint === 'Claude is drafting') || queue.some(q => OPEN.includes(q.status));
    useEffect(() => {
        if (!drafting) return;
        const timer = setInterval(load, POLL_MS);
        return () => clearInterval(timer);
    }, [drafting, load]);

    const numbers = useMemo(() => networkNumbers(contacts, today), [contacts, today]);

    const searched = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return contacts;
        return contacts.filter(c => [c.name, c.title, c.job_companies?.name, c.jobs?.role, c.notes].some(v => v?.toLowerCase().includes(q)));
    }, [contacts, searchQuery]);

    const kindCounts = useMemo(() => {
        const counts = new Map<ContactKind, number>();
        for (const c of searched) if (c.status !== 'dismissed') counts.set(c.kind, (counts.get(c.kind) ?? 0) + 1);
        return counts;
    }, [searched]);

    const stageCounts = useMemo(() => {
        const counts: Record<string, number> = { all: 0, act: 0, waiting: 0, replied: 0, closed: 0 };
        for (const c of searched) {
            if (kind !== 'all' && c.kind !== kind) continue;
            counts[networkState(c, today).stage] += 1;
            if (c.status !== 'dismissed') counts.all += 1;
        }
        return counts;
    }, [searched, kind, today]);

    const visible = useMemo(() => searched
        .map(c => ({ c, state: networkState(c, today) }))
        .filter(({ c, state }) => (kind === 'all' || c.kind === kind) && (stage === 'all' ? c.status !== 'dismissed' : state.stage === stage))
        .sort((a, b) => STAGE_ORDER.indexOf(a.state.stage) - STAGE_ORDER.indexOf(b.state.stage)),
    [searched, kind, stage, today]);

    const tiles = [
        { label: 'People', value: numbers.people, icon: Users, note: 'in your network' },
        { label: 'To act on', value: numbers.toAct, icon: Sparkles, note: numbers.toAct ? 'messages, requests, follow-ups' : 'all caught up' },
        { label: 'Messaged', value: numbers.messaged, icon: PenLine, note: `${numbers.waiting} waiting on them` },
        { label: 'Reply rate', value: numbers.replyRate === null ? '–' : `${Math.round(numbers.replyRate * 100)}%`, icon: MessageSquareReply, note: 'of people you messaged' },
    ];

    return (
        <div className="space-y-5">
            {/* Numbers */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {tiles.map(t => (
                    <div key={t.label} className={cn(GLASS_CARD, 'p-4')}>
                        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-300">
                            <t.icon className="h-3.5 w-3.5 text-indigo-200" /> {t.label}
                        </div>
                        <div className="mt-2 text-3xl font-semibold tabular-nums tracking-tight text-white">{t.value}</div>
                        <div className="mt-0.5 text-sm text-slate-300">{t.note}</div>
                    </div>
                ))}
            </div>

            {/* Filters */}
            <div className="space-y-3">
                <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Stage">
                    {NETWORK_STAGES.map(s => (
                        <button key={s.id} type="button" role="tab" aria-selected={stage === s.id} onClick={() => setStage(s.id)} className={chip(stage === s.id)}>
                            {s.label} <span className="ml-1 tabular-nums text-xs text-slate-400">{stageCounts[s.id]}</span>
                        </button>
                    ))}
                </div>
                <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]" aria-label="Type">
                    <button type="button" onClick={() => setKind('all')} className={cn(chip(kind === 'all'), 'py-1 text-xs')}>All types</button>
                    {KIND_ORDER.filter(k => kindCounts.get(k)).map(k => (
                        <button key={k} type="button" onClick={() => setKind(k)} className={cn(chip(kind === k), 'py-1 text-xs')}>
                            {KIND_LABEL[k]} <span className="ml-1 tabular-nums text-slate-400">{kindCounts.get(k)}</span>
                        </button>
                    ))}
                </div>
            </div>

            {error && <p className="text-sm text-red-300">{error}</p>}
            {loading && <p className="flex items-center gap-2 text-sm text-slate-300"><Loader2 className="h-4 w-4 animate-spin" /> Loading your network…</p>}

            {!loading && contacts.length === 0 && (
                <div className={cn(GLASS_CARD, 'flex flex-col items-center gap-3 p-10 text-center')}>
                    <Users className="h-8 w-8 text-indigo-200" />
                    <div className="text-lg font-semibold text-white">Start your network</div>
                    <p className="max-w-md text-sm text-slate-300">Add recruiters, hiring managers and people who could refer you. Claude drafts the first message and reminds you to follow up. Claude can add people here too.</p>
                    <Button onClick={() => onAddOpenChange(true)} className={PRIMARY}><UserPlus className="h-4 w-4" /> Add a person</Button>
                </div>
            )}

            {!loading && contacts.length > 0 && visible.length === 0 && (
                <div className="flex h-28 items-center justify-center rounded-2xl border border-dashed border-white/15 text-sm text-slate-300">
                    {stage === 'act' ? 'Nothing to act on. Nice.' : 'No one matches. Try another filter.'}
                </div>
            )}

            {/* People */}
            <div className="space-y-2 pb-16">
                {visible.map(({ c, state }) => (
                    <PersonRow key={c.id} contact={c} hint={state.hint} tone={state.tone} open={openId === c.id}
                        onToggle={() => setOpenId(id => (id === c.id ? null : c.id))}
                        queue={queue.filter(q => q.contact_id === c.id)} onChanged={load} />
                ))}
            </div>

            <AddPersonDialog open={addOpen} onOpenChange={onAddOpenChange} onAdded={load} />
        </div>
    );
};

// ---------- one person ----------

const PersonRow = ({ contact: c, hint, tone, open, onToggle, queue, onChanged }: {
    contact: NetworkContact; hint: string; tone: HintTone; open: boolean; onToggle: () => void; queue: QueueItem[]; onChanged: () => void;
}) => {
    const navigate = useNavigate();
    const [notes, setNotes] = useState(c.notes ?? '');
    const [busy, setBusy] = useState(false);
    const company = c.job_companies?.name ?? c.jobs?.company;
    const followUpQueued = queue.some(q => q.kind === 'draft_followup' && OPEN.includes(q.status));
    const canFollowUp = c.status === 'messaged' && !currentDraft(c);
    const status = STATUS_LABEL[c.status];

    const queueFollowUp = async () => {
        setBusy(true);
        try {
            await requestQueue('draft_followup', { contactId: c.id, companyId: c.company_id ?? undefined, jobId: c.job_id ?? undefined });
            onChanged();
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className={cn('overflow-hidden rounded-2xl border transition-colors', open ? 'border-white/20 bg-white/[0.07]' : 'border-white/[0.08] bg-white/[0.04] hover:border-white/20 hover:bg-white/[0.07]')}>
            <button type="button" onClick={onToggle} aria-expanded={open} className="grid w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left sm:grid-cols-[40px_minmax(0,1.6fr)_minmax(0,1fr)_auto_20px] sm:gap-4 sm:px-5">
                <span className={cn('flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold ring-1', KIND_TONE[c.kind])}>{initials(c.name)}</span>
                <span className="min-w-0">
                    <span className="flex items-center gap-2">
                        <span className="truncate text-[15px] font-semibold text-white">{c.name}</span>
                        <span className="hidden shrink-0 text-[11px] uppercase tracking-wider text-slate-400 sm:inline">{KIND_LABEL[c.kind]}</span>
                    </span>
                    <span className="block truncate text-sm text-slate-300">{[c.title, company].filter(Boolean).join(' · ') || KIND_LABEL[c.kind]}</span>
                </span>
                <span className="hidden min-w-0 items-center gap-1.5 text-sm text-slate-300 sm:flex">
                    {c.jobs ? <><Briefcase className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="truncate">{c.jobs.role}</span></> : <span className="text-slate-500">No job linked</span>}
                </span>
                <span className={cn('justify-self-end whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ring-1', HINT_TONE[tone])}>
                    {followUpQueued ? 'Claude is drafting' : hint}
                </span>
                <ChevronDown className={cn('hidden h-4 w-4 text-slate-400 transition-transform sm:block', open && 'rotate-180')} />
            </button>

            {open && (
                <div className="space-y-4 border-t border-white/10 px-4 pb-5 pt-4 sm:px-5">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-slate-300">
                        <span className={cn('rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide', status.tone)}>{status.label}</span>
                        {company && <span className="flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5 text-slate-400" /> {company}</span>}
                        {c.jobs && (
                            <button type="button" onClick={() => navigate(`/jobs/${c.job_id}?tab=people`)} className="flex items-center gap-1.5 text-indigo-200 hover:text-white">
                                <Briefcase className="h-3.5 w-3.5" /> {c.jobs.role}
                            </button>
                        )}
                        <span className="text-slate-400">Added {format(new Date(c.created_at), 'd MMM')}{c.source === 'claude_research' ? ' by Claude' : ''}</span>
                    </div>

                    <ContactCard key={`${c.id}-${c.status}-${currentDraft(c)?.id ?? 'none'}`} contact={c} onChanged={onChanged} />

                    {canFollowUp && (
                        <div className="flex flex-wrap items-center gap-2">
                            <Button size="sm" onClick={queueFollowUp} disabled={busy || followUpQueued} className={cn(SECONDARY, 'h-9')}>
                                {followUpQueued ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PenLine className="h-3.5 w-3.5" />}
                                {followUpQueued ? 'Claude is drafting a follow-up' : 'Draft a follow-up'}
                            </Button>
                        </div>
                    )}

                    <div className="space-y-1.5">
                        <div className={LABEL}>Notes</div>
                        <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} placeholder="How you met, what you talked about, roles they handle…"
                            onBlur={() => { if (notes !== (c.notes ?? '')) updateContact(c.id, { notes: notes.trim() || null }).then(onChanged); }}
                            className={cn(FIELD, 'text-sm')} />
                    </div>
                </div>
            )}
        </div>
    );
};

// ---------- add a person ----------

const EMPTY = { name: '', kind: 'recruiter' as ContactKind, company: '', title: '', linkedin: '', email: '', jobId: '', notes: '', draft: true };

const AddPersonDialog = ({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (open: boolean) => void; onAdded: () => void }) => {
    const jobs = useJobTrackerStore(s => s.jobs);
    const [form, setForm] = useState(EMPTY);
    const [companies, setCompanies] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const activeJobs = useMemo(() => jobs.filter(j => ['to_review', 'wishlist', 'applied', 'interviewing', 'offer'].includes(j.status)), [jobs]);
    const set = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) => setForm(f => ({ ...f, [key]: value }));

    useEffect(() => {
        if (open) loadCompanyNames().then(setCompanies).catch(() => setCompanies([]));
    }, [open]);

    const close = (next: boolean) => {
        if (!next) { setForm(EMPTY); setError(null); }
        onOpenChange(next);
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!form.name.trim()) return;
        setBusy(true);
        setError(null);
        try {
            await addNetworkContact({
                name: form.name, kind: form.kind, company: form.company, title: form.title, linkedinUrl: form.linkedin,
                email: form.email, jobId: form.jobId || null, notes: form.notes, draft: form.draft,
            });
            onAdded();
            close(false);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={close}>
            <DialogContent className="gap-0 overflow-hidden rounded-[28px] border border-white/15 bg-gradient-to-b from-[#2a3650]/95 to-[#1e283c]/95 p-0 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.85)] backdrop-blur-2xl sm:max-w-xl sm:rounded-[28px]">
                <div aria-hidden className="pointer-events-none absolute -left-24 -top-32 h-72 w-72 rounded-full bg-indigo-500/20 blur-3xl" />
                <form onSubmit={submit} className="relative space-y-5 p-6 sm:p-7">
                    <DialogHeader className="space-y-1">
                        <DialogTitle className="text-xl font-semibold tracking-tight text-white">Add a person</DialogTitle>
                        <DialogDescription className="text-[15px] text-slate-300">A recruiter, hiring manager or someone who could refer you. No job needed.</DialogDescription>
                    </DialogHeader>

                    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Type">
                        {KIND_ORDER.map(k => (
                            <button key={k} type="button" role="radio" aria-checked={form.kind === k} onClick={() => set('kind', k)} className={cn(chip(form.kind === k), 'py-1 text-xs')}>
                                {KIND_LABEL[k]}
                            </button>
                        ))}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="space-y-1.5"><span className={LABEL}>Name</span>
                            <Input autoFocus value={form.name} onChange={e => set('name', e.target.value)} className={cn(FIELD, 'h-11')} required /></label>
                        <label className="space-y-1.5"><span className={LABEL}>Company or agency</span>
                            <Input value={form.company} onChange={e => set('company', e.target.value)} list="network-companies" placeholder="Optional" className={cn(FIELD, 'h-11')} /></label>
                        <label className="space-y-1.5"><span className={LABEL}>Title</span>
                            <Input value={form.title} onChange={e => set('title', e.target.value)} placeholder="e.g. Senior Tech Recruiter" className={cn(FIELD, 'h-11')} /></label>
                        <label className="space-y-1.5"><span className={LABEL}>LinkedIn</span>
                            <Input value={form.linkedin} onChange={e => set('linkedin', e.target.value)} placeholder="Profile URL" className={cn(FIELD, 'h-11')} /></label>
                        <label className="space-y-1.5"><span className={LABEL}>Email</span>
                            <Input type="email" value={form.email} onChange={e => set('email', e.target.value)} placeholder="Only if they gave it" className={cn(FIELD, 'h-11')} /></label>
                        <label className="space-y-1.5"><span className={LABEL}>About a job</span>
                            <select value={form.jobId} onChange={e => set('jobId', e.target.value)} className={cn(FIELD, 'h-11 w-full border px-3 text-sm')}>
                                <option value="" className="bg-[#243044]">No job, just networking</option>
                                {activeJobs.map(j => <option key={j.id} value={j.id} className="bg-[#243044]">{j.role} · {j.company}</option>)}
                            </select></label>
                    </div>
                    <datalist id="network-companies">{companies.map(n => <option key={n} value={n} />)}</datalist>

                    <label className="block space-y-1.5"><span className={LABEL}>Notes</span>
                        <Textarea value={form.notes} onChange={e => set('notes', e.target.value)} rows={2} placeholder="How you met, roles they recruit for…" className={cn(FIELD, 'text-sm')} /></label>

                    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
                        <input type="checkbox" checked={form.draft} onChange={e => set('draft', e.target.checked)} className="mt-0.5 h-4 w-4 accent-indigo-400" />
                        <span className="text-sm text-slate-200">
                            <span className="font-medium text-white">Draft a first message</span>
                            <span className="block text-slate-300">Claude writes it on your Mac within a few minutes. You send it yourself.</span>
                        </span>
                    </label>

                    {error && <p className="text-sm text-red-300">{error}</p>}
                    <div className="flex justify-end gap-2">
                        <Button type="button" onClick={() => close(false)} className={SECONDARY}>Cancel</Button>
                        <Button type="submit" disabled={busy || !form.name.trim()} className={PRIMARY}>
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Add person
                        </Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
};
