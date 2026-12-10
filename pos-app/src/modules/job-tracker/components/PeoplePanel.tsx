import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Linkedin, Loader2, MessageSquare, PenLine, Plus, Search, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ContactCard } from './ContactCard';
import {
    Company, Connection, Contact, ContactKind, KIND_LABEL, QUEUE_TEXT, QueueItem, QueueKind,
    addManualContact, cancelQueueItem, currentDraft, loadCompany, loadConnectionsAt, loadContacts, loadQueue, requestQueue,
} from '../outreach';

// People to reach about a job (jobId) or a target company with no open role
// (companyId only). The worker on Aamir's Mac fills it; confirming a person
// (Reach out) queues their draft automatically (database trigger).

const OPEN = ['requested', 'in_progress', 'waiting_on_you'];
const POLL_MS = 15000;
const ORDER: Contact['status'][] = ['suggested', 'connected', 'confirmed', 'connect_sent', 'messaged', 'replied', 'no_reply'];

const QUEUE_STATE: Record<QueueItem['status'], string> = {
    requested: 'queued',
    in_progress: 'Claude is working on it',
    waiting_on_you: 'Claude needs you in Claude Code',
    ready: 'done',
    failed: 'failed',
};

const ago = (v: string) => formatDistanceToNow(new Date(v), { addSuffix: true });

interface PeoplePanelProps {
    companyId: string | null | undefined;
    jobId?: string;
    companyName: string;
    /** Replaces the card styling (the Add a job dialog uses a glass card). */
    className?: string;
}

export const PeoplePanel = ({ companyId, jobId, companyName, className }: PeoplePanelProps) => {
    const [contacts, setContacts] = useState<Contact[]>([]);
    const [queue, setQueue] = useState<QueueItem[]>([]);
    const [company, setCompany] = useState<Company | null>(null);
    const [connections, setConnections] = useState<Connection[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [showDismissed, setShowDismissed] = useState(false);
    const [adding, setAdding] = useState(false);
    const [form, setForm] = useState({ name: '', title: '', linkedin: '', email: '', kind: 'hiring_manager' as ContactKind });

    const target = useMemo(() => (jobId ? { jobId } : { companyId: companyId ?? undefined }), [jobId, companyId]);

    const load = useCallback(async () => {
        try {
            const [people, items, co] = await Promise.all([
                loadContacts(target),
                loadQueue(target),
                companyId ? loadCompany(companyId) : Promise.resolve(null),
            ]);
            setContacts(people);
            setQueue(items);
            setCompany(co);
            if (co) setConnections(await loadConnectionsAt(co));
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }, [target, companyId]);

    useEffect(() => { load(); }, [load]);

    // The plan card shows create_plan and evaluate; this panel only polls while they run, so new people appear.
    const allOpen = queue.filter(q => OPEN.includes(q.status)).length;
    const openItems = queue.filter(q => OPEN.includes(q.status) && q.kind !== 'create_plan' && q.kind !== 'evaluate');
    useEffect(() => {
        if (allOpen === 0) return;
        const timer = setInterval(load, POLL_MS);
        return () => clearInterval(timer);
    }, [allOpen, load]);

    const queueWork = async (kind: QueueKind) => {
        try {
            await requestQueue(kind, jobId ? { jobId, companyId: companyId ?? undefined } : { companyId: companyId ?? undefined });
            await load();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };

    const addPerson = async (input: { name: string; title?: string; kind: ContactKind; linkedinUrl?: string; email?: string }) => {
        if (!companyId) return;
        try {
            await addManualContact({ companyId, jobId: jobId ?? null, ...input });
            await load();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };

    const active = contacts.filter(c => c.status !== 'dismissed').sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
    const dismissed = contacts.filter(c => c.status === 'dismissed');
    const needDraft = contacts.filter(c => ['confirmed', 'connect_sent', 'connected'].includes(c.status) && !currentDraft(c)).length;
    const knownUrls = new Set(contacts.map(c => c.linkedin_url).filter(Boolean));
    const freshConnections = connections.filter(c => !c.linkedin_url || !knownUrls.has(c.linkedin_url));
    const findKind: QueueKind = jobId ? 'find_people' : 'gambit_company';
    const lastFind = queue.find(q => q.kind === findKind);

    if (!companyId) {
        return (
            <div className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                People appear here once this job is linked to a company (after the outreach database update).
            </div>
        );
    }

    return (
        <section className={className ?? 'rounded-2xl border border-white/5 bg-surface-elevated p-6 space-y-4'}>
            <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Users className="h-4 w-4 text-sky-400" /> People {jobId ? 'to reach' : `at ${companyName}`}
                    {active.length > 0 && <span className="text-xs font-normal text-muted-foreground">{active.length}</span>}
                </div>
                <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => queueWork(findKind)} disabled={openItems.some(q => q.kind === findKind)} className="gap-1.5">
                        <Search className="h-3.5 w-3.5" /> {lastFind ? (jobId ? 'Find more people' : 'Research again') : QUEUE_TEXT[findKind]}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => queueWork('draft_intro')} disabled={needDraft === 0 || openItems.some(q => q.kind === 'draft_intro')} className="gap-1.5" title={needDraft === 0 ? 'Confirm someone first' : `Draft for ${needDraft} ${needDraft === 1 ? 'person' : 'people'}`}>
                        <PenLine className="h-3.5 w-3.5" /> Draft messages{needDraft > 0 ? ` (${needDraft})` : ''}
                    </Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setAdding(v => !v)} title="Add a person yourself">
                        {adding ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    </Button>
                </div>
            </div>

            {/* Queue state */}
            {openItems.map(q => (
                <div key={q.id} className="flex items-center gap-2 text-sm text-zinc-300">
                    {q.status === 'in_progress' ? <Loader2 className="h-4 w-4 animate-spin text-blue-300" /> : <MessageSquare className="h-4 w-4 text-muted-foreground" />}
                    <span className="flex-1">
                        {QUEUE_TEXT[q.kind]}: {QUEUE_STATE[q.status]} {q.status === 'requested' && <>({ago(q.requested_at)}). Starts within a minute while your Mac is on.</>}
                    </span>
                    {q.status === 'requested' && (
                        <Button size="sm" variant="ghost" onClick={async () => { await cancelQueueItem(q.id); load(); }} className="h-7 text-muted-foreground">Cancel</Button>
                    )}
                </div>
            ))}
            {queue.filter(q => !OPEN.includes(q.status) && q.message && q.kind !== 'create_plan' && q.kind !== 'evaluate').slice(0, 1).map(q => (
                <p key={q.id} className={`text-sm ${q.status === 'failed' ? 'text-red-300' : 'text-zinc-400'}`}>Claude ({ago(q.updated_at)}): {q.message}</p>
            ))}

            {/* Add manually */}
            {adding && (
                <form
                    className="grid grid-cols-1 md:grid-cols-2 gap-2 rounded-xl border border-white/5 p-3"
                    onSubmit={async e => {
                        e.preventDefault();
                        if (!form.name.trim()) return;
                        await addPerson({ name: form.name, title: form.title, kind: form.kind, linkedinUrl: form.linkedin, email: form.email });
                        setForm({ name: '', title: '', linkedin: '', email: '', kind: 'hiring_manager' });
                        setAdding(false);
                    }}
                >
                    <Input placeholder="Name" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
                    <Input placeholder="Title" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
                    <Input placeholder="LinkedIn URL" value={form.linkedin} onChange={e => setForm(f => ({ ...f, linkedin: e.target.value }))} />
                    <Input placeholder="Email (if public)" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
                    <select value={form.kind} onChange={e => setForm(f => ({ ...f, kind: e.target.value as ContactKind }))} className="h-9 rounded-md border border-border bg-background px-2 text-sm">
                        {(Object.keys(KIND_LABEL) as ContactKind[]).map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                    </select>
                    <Button type="submit" size="sm">Add person</Button>
                </form>
            )}

            {/* People you already know there */}
            {freshConnections.length > 0 && (
                <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/[0.03] p-3 space-y-2">
                    <div className="text-sm text-emerald-200">You know {freshConnections.length} {freshConnections.length === 1 ? 'person' : 'people'} at {company?.name ?? companyName}</div>
                    <ul className="space-y-1.5">
                        {freshConnections.slice(0, 8).map(c => (
                            <li key={c.id} className="flex items-center gap-2 text-sm">
                                <span className="text-foreground">{[c.first_name, c.last_name].filter(Boolean).join(' ')}</span>
                                <span className="text-zinc-500 truncate flex-1">{c.position}</span>
                                {c.linkedin_url && <a href={c.linkedin_url} target="_blank" rel="noopener noreferrer" className="text-sky-400"><Linkedin className="h-3.5 w-3.5" /></a>}
                                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => addPerson({ name: [c.first_name, c.last_name].filter(Boolean).join(' '), title: c.position ?? undefined, kind: 'mutual', linkedinUrl: c.linkedin_url ?? undefined })}>
                                    Reach out
                                </Button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {error && <p className="text-sm text-red-300">{error}</p>}
            {loading && <p className="text-sm text-muted-foreground">Loading people…</p>}
            {!loading && active.length === 0 && openItems.length === 0 && (
                <p className="text-sm text-muted-foreground">
                    No one yet. <span className="text-foreground">{QUEUE_TEXT[findKind]}</span> asks Claude to look for the hiring manager, the recruiter and people in the team on public pages. Press Reach out on a person and Claude drafts their message.
                </p>
            )}

            <div className="space-y-3">
                {active.map(c => <ContactCard key={`${c.id}-${c.status}-${currentDraft(c)?.id ?? 'none'}`} contact={c} onChanged={load} />)}
            </div>

            {dismissed.length > 0 && (
                <div className="space-y-3">
                    <button onClick={() => setShowDismissed(v => !v)} className="text-xs text-muted-foreground hover:text-foreground">
                        {showDismissed ? 'Hide' : 'Show'} {dismissed.length} dismissed
                    </button>
                    {showDismissed && dismissed.map(c => <ContactCard key={`${c.id}-${c.status}`} contact={c} onChanged={load} />)}
                </div>
            )}
        </section>
    );
};
