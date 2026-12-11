// Job outreach (docs/specs/JOB_OUTREACH.md). Claude Code researches people and
// drafts messages through the MCP server (mcp-server/src/outreachService.ts);
// this module is where Aamir confirms people, copies drafts and records what he
// sent. Nothing in POS sends a message.
import { supabase } from '@/lib/supabase';
import {
    Company, Connection, Contact, ContactKind, ContactMessage, ParsedConnection, QueueItem, QueueKind,
    companyKey, daysFromNow, normaliseLinkedIn, weekStart,
} from './outreachUtils';

export * from './outreachUtils';

// ---------- Data access ----------

const CONTACT_COLUMNS = 'id, company_id, job_id, name, title, kind, linkedin_url, email, source, evidence_url, why, status, next_action_on, status_changed_at, notes, created_at, contact_messages(id, contact_id, channel, purpose, subject, draft, final_text, status, sent_at, replied_at, created_at)';

export const loadContacts = async (filter: { jobId?: string; companyId?: string }) => {
    let query = supabase.from('job_contacts').select(CONTACT_COLUMNS).order('created_at', { ascending: true });
    if (filter.jobId) query = query.eq('job_id', filter.jobId);
    if (filter.companyId) query = query.eq('company_id', filter.companyId);
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as Contact[];
};

export const updateContact = async (id: string, fields: Partial<Pick<Contact, 'status' | 'next_action_on' | 'notes' | 'kind' | 'linkedin_url'>>) => {
    const now = new Date().toISOString();
    const { error } = await supabase.from('job_contacts')
        .update({ ...fields, ...(fields.status ? { status_changed_at: now } : {}), updated_at: now })
        .eq('id', id);
    if (error) throw error;
};

export const addManualContact = async (input: { companyId: string; jobId?: string | null; name: string; title?: string; kind: ContactKind; linkedinUrl?: string; email?: string }) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not signed in');
    const { error } = await supabase.from('job_contacts').insert({
        user_id: user.id,
        company_id: input.companyId,
        job_id: input.jobId ?? null,
        name: input.name.trim(),
        title: input.title?.trim() || null,
        kind: input.kind,
        linkedin_url: normaliseLinkedIn(input.linkedinUrl),
        email: input.email?.trim() || null,
        source: 'manual',
        status: 'confirmed',
    });
    if (error) throw error;
};

// ---------- Networking (every person, with or without a job) ----------

export interface NetworkContact extends Contact {
    job_companies: { name: string } | null;
    jobs: { role: string; company: string; status: string } | null;
}

export const loadNetwork = async () => {
    const { data, error } = await supabase.from('job_contacts')
        .select(`${CONTACT_COLUMNS}, job_companies(name), jobs(role, company, status)`)
        .order('status_changed_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as unknown as NetworkContact[];
};

export const loadCompanyNames = async () => {
    const { data, error } = await supabase.from('job_companies').select('name').order('name');
    if (error) throw error;
    return (data ?? []).map(c => c.name as string);
};

/** The company row for a name, created if it's new (same key as the database's job_company_key). */
export const ensureCompany = async (name: string, userId: string) => {
    const key = companyKey(name);
    if (!key) return null;
    const { data: existing, error } = await supabase.from('job_companies').select('id').eq('name_key', key).maybeSingle();
    if (error) throw error;
    if (existing) return existing.id as string;
    const { data, error: insErr } = await supabase.from('job_companies').insert({ user_id: userId, name: name.trim(), name_key: key }).select('id').single();
    if (insErr) throw insErr;
    return data.id as string;
};

export const addNetworkContact = async (input: {
    name: string; kind: ContactKind; company?: string; title?: string; linkedinUrl?: string; email?: string;
    jobId?: string | null; notes?: string; draft: boolean;
}) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not signed in');
    let companyId: string | null = null;
    if (input.jobId) {
        const { data: job } = await supabase.from('jobs').select('company_id').eq('id', input.jobId).maybeSingle();
        companyId = job?.company_id ?? null;
    }
    if (!companyId && input.company?.trim()) companyId = await ensureCompany(input.company, user.id);
    const { error } = await supabase.from('job_contacts').insert({
        user_id: user.id,
        company_id: companyId,
        job_id: input.jobId ?? null,
        name: input.name.trim(),
        title: input.title?.trim() || null,
        kind: input.kind,
        linkedin_url: normaliseLinkedIn(input.linkedinUrl),
        email: input.email?.trim() || null,
        notes: input.notes?.trim() || null,
        source: 'manual',
        // Confirmed queues their first message (database trigger); suggested just keeps track of them.
        status: input.draft ? 'confirmed' : 'suggested',
    });
    if (error) {
        if (error.code === '23505') throw new Error('Someone with that LinkedIn profile is already in your network.');
        throw error;
    }
};

export const saveMessageEdit = async (id: string, finalText: string | null) => {
    const { error } = await supabase.from('contact_messages').update({ final_text: finalText, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
};

export const markMessageSent = async (message: ContactMessage, contact: Contact) => {
    const now = new Date().toISOString();
    const { error } = await supabase.from('contact_messages').update({ status: 'sent', sent_at: now, updated_at: now }).eq('id', message.id);
    if (error) throw error;
    // Follow up a week after any message if there's no reply.
    await updateContact(contact.id, { status: 'messaged', next_action_on: daysFromNow(7) });
};

export const markReplied = async (contact: Contact) => {
    const now = new Date().toISOString();
    const lastSent = contact.contact_messages.filter(m => m.status === 'sent').sort((a, b) => (b.sent_at ?? '').localeCompare(a.sent_at ?? ''))[0];
    if (lastSent) await supabase.from('contact_messages').update({ replied_at: now, updated_at: now }).eq('id', lastSent.id);
    await updateContact(contact.id, { status: 'replied', next_action_on: null });
};

export const loadQueue = async (filter: { jobId?: string; companyId?: string }) => {
    let query = supabase.from('job_queue').select('id, kind, status, job_id, company_id, contact_id, note, message, requested_at, updated_at').order('requested_at', { ascending: false });
    if (filter.jobId) query = query.eq('job_id', filter.jobId);
    if (filter.companyId) query = query.eq('company_id', filter.companyId);
    const { data, error } = await query.limit(20);
    if (error) throw error;
    return (data ?? []) as QueueItem[];
};

export const requestQueue = async (kind: QueueKind, target: { jobId?: string; companyId?: string; contactId?: string }, note?: string) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not signed in');
    const { error } = await supabase.from('job_queue').insert({
        user_id: user.id, kind, job_id: target.jobId ?? null, company_id: target.companyId ?? null, contact_id: target.contactId ?? null, note: note?.trim() || null,
    });
    if (error) throw error;
};

export const cancelQueueItem = async (id: string) => {
    const { error } = await supabase.from('job_queue').delete().eq('id', id).eq('status', 'requested');
    if (error) throw error;
};

export const loadCompany = async (id: string) => {
    const { data, error } = await supabase.from('job_companies').select('id, name, name_key, aliases, careers_url, target_rank, target_status, notes').eq('id', id).maybeSingle();
    if (error) throw error;
    return data as Company | null;
};

export const loadTargetCompanies = async () => {
    const { data, error } = await supabase.from('job_companies')
        .select('id, name, name_key, aliases, careers_url, target_rank, target_status, notes')
        .not('target_rank', 'is', null)
        .order('target_rank', { ascending: true });
    if (error) throw error;
    return (data ?? []) as Company[];
};

export const updateCompany = async (id: string, fields: Partial<Pick<Company, 'target_status' | 'notes'>>) => {
    const { error } = await supabase.from('job_companies').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
};

const companyKeys = (company: Pick<Company, 'name' | 'aliases'>) => [...new Set([company.name, ...company.aliases].map(companyKey).filter(Boolean))];

export const loadConnectionsAt = async (company: Pick<Company, 'name' | 'aliases'>) => {
    const keys = companyKeys(company);
    if (keys.length === 0) return [];
    const { data, error } = await supabase.from('linkedin_connections')
        .select('id, first_name, last_name, linkedin_url, company, company_key, position, connected_on')
        .in('company_key', keys);
    if (error) throw error;
    return (data ?? []) as Connection[];
};

// Connection counts per company key, for the Targets tab.
export const loadConnectionCounts = async () => {
    const counts = new Map<string, number>();
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase.from('linkedin_connections').select('company_key').range(from, from + pageSize - 1);
        if (error) throw error;
        for (const row of data ?? []) if (row.company_key) counts.set(row.company_key, (counts.get(row.company_key) ?? 0) + 1);
        if (!data || data.length < pageSize) break;
    }
    return counts;
};

export const countConnections = (counts: Map<string, number>, company: Pick<Company, 'name' | 'aliases'>) =>
    companyKeys(company).reduce((sum, k) => sum + (counts.get(k) ?? 0), 0);

export const connectionsSummary = async () => {
    const { count, error } = await supabase.from('linkedin_connections').select('id', { count: 'exact', head: true });
    if (error) throw error;
    const { data } = await supabase.from('linkedin_connections').select('imported_at').order('imported_at', { ascending: false }).limit(1);
    return { count: count ?? 0, importedAt: data?.[0]?.imported_at as string | undefined };
};

// Replaces the stored connections with a fresh LinkedIn export.
export const importConnections = async (rows: ParsedConnection[]) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not signed in');
    const { error: delErr } = await supabase.from('linkedin_connections').delete().eq('user_id', user.id);
    if (delErr) throw delErr;
    const now = new Date().toISOString();
    for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500).map(r => ({ ...r, user_id: user.id, imported_at: now }));
        const { error } = await supabase.from('linkedin_connections').insert(chunk);
        if (error) throw error;
    }
    return rows.length;
};

export const sentThisWeek = async () => {
    const { count, error } = await supabase.from('contact_messages')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'sent')
        .gte('sent_at', weekStart(new Date()).toISOString());
    if (error) throw error;
    return count ?? 0;
};
