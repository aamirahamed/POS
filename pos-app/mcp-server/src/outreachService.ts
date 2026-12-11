import { supabase, MCP_USER_ID } from './supabase.js';

// Job outreach (docs/specs/JOB_OUTREACH.md). Aamir queues work from the Job
// Tracker; Claude Code picks it up ("run the job queue"), researches people on
// public pages, adds them as suggestions and drafts messages. Aamir confirms
// people and sends every message himself, so nothing here sends anything, and
// Claude can never mark a person confirmed or a message sent.

const QUEUE_KINDS = ['create_plan', 'evaluate', 'find_people', 'draft_intro', 'draft_followup', 'gambit_company'];
const QUEUE_STATUSES = ['in_progress', 'waiting_on_you', 'ready', 'failed'];
const CONTACT_KINDS = ['hiring_manager', 'recruiter', 'referrer', 'peer', 'mutual', 'other'];
const CONTACT_SOURCES = ['claude_research', 'linkedin_connection', 'manual'];
const CHANNELS = ['linkedin_message', 'email'];
const PURPOSES = ['intro', 'follow_up_1', 'follow_up_2'];

const str = (v: unknown) => (v === undefined || v === null || String(v).trim() === '' ? undefined : String(v).trim());
const pick = (v: unknown, allowed: string[], fallback: string) => {
    const s = str(v)?.toLowerCase();
    return s && allowed.includes(s) ? s : fallback;
};

// Same rule as the database function job_company_key.
export const companyKey = (name: string) => name
    .toLowerCase()
    .replace(/\b(pty|ltd|limited|inc|llc|plc|co|corp|corporation|group|holdings|australia|aust)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// LinkedIn profile URLs vary (trailing slash, query, locale subdomain); store one form.
export const normaliseLinkedIn = (url?: string) => {
    if (!url) return undefined;
    const m = url.match(/linkedin\.com\/in\/([^/?#]+)/i);
    return m ? `https://www.linkedin.com/in/${decodeURIComponent(m[1]).toLowerCase()}` : url.trim();
};

const ensureCompany = async (name: string) => {
    const key = companyKey(name);
    if (!key) throw new Error(`company name "${name}" is empty after normalising`);
    const { data: existing, error } = await supabase
        .from('job_companies').select('id, name').eq('user_id', MCP_USER_ID).eq('name_key', key).maybeSingle();
    if (error) throw error;
    if (existing) return existing.id as string;
    const { data, error: insErr } = await supabase
        .from('job_companies').insert({ user_id: MCP_USER_ID, name, name_key: key }).select('id').single();
    if (insErr) throw insErr;
    return data.id as string;
};

// ---------- Queue ----------

export const listJobQueue = async (opts: { includeActive?: boolean } = {}) => {
    const statuses = opts.includeActive ? ['requested', 'in_progress', 'waiting_on_you'] : ['requested'];
    const { data, error } = await supabase
        .from('job_queue')
        .select('id, kind, status, note, message, requested_at, job_id, company_id, contact_id, jobs(company, role, url, status, fit_score, report_path, docs_status), job_companies(name, careers_url, target_rank), job_contacts(name, title, kind, email, linkedin_url)')
        .eq('user_id', MCP_USER_ID)
        .in('status', statuses)
        .order('requested_at', { ascending: true });
    if (error) throw error;
    return data ?? [];
};

export const updateJobQueueItem = async (input: { id?: unknown; status?: unknown; message?: unknown }) => {
    const id = str(input.id);
    const status = str(input.status);
    if (!id) throw new Error('id is required');
    if (!status || !QUEUE_STATUSES.includes(status)) throw new Error(`status must be one of ${QUEUE_STATUSES.join(', ')}`);
    const { data, error } = await supabase
        .from('job_queue')
        .update({ status, message: str(input.message) ?? null, updated_at: new Date().toISOString() })
        .eq('id', id).eq('user_id', MCP_USER_ID)
        .select('id, kind, status').maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('queue item not found');
    return data;
};

// ---------- People ----------

export const upsertContacts = async (contacts: unknown) => {
    if (!Array.isArray(contacts) || contacts.length === 0) throw new Error('contacts must be a non-empty array');
    if (contacts.length > 50) throw new Error('send at most 50 contacts per call');
    const results: { name: string; id?: string; action: string; error?: string }[] = [];

    for (const raw of contacts as Record<string, unknown>[]) {
        const name = str(raw?.name);
        try {
            if (!name) throw new Error('each contact needs a name');
            const jobId = str(raw.job_id);
            let companyName = str(raw.company);
            let companyId: string | undefined;
            if (jobId) {
                const { data: job, error } = await supabase.from('jobs').select('company, company_id').eq('id', jobId).eq('user_id', MCP_USER_ID).maybeSingle();
                if (error) throw error;
                if (!job) throw new Error(`job ${jobId} not found`);
                companyId = job.company_id ?? undefined;
                companyName = companyName ?? job.company;
            }
            // Networking contacts need neither a job nor a company (e.g. an independent recruiter).
            if (!companyId && companyName) companyId = await ensureCompany(companyName);

            const linkedin = normaliseLinkedIn(str(raw.linkedin_url));
            const row = {
                user_id: MCP_USER_ID,
                company_id: companyId ?? null,
                job_id: jobId ?? null,
                name,
                title: str(raw.title) ?? null,
                kind: pick(raw.kind, CONTACT_KINDS, 'peer'),
                linkedin_url: linkedin ?? null,
                email: str(raw.email) ?? null,
                source: pick(raw.source, CONTACT_SOURCES, 'claude_research'),
                evidence_url: str(raw.evidence_url) ?? null,
                why: str(raw.why) ?? null,
            };

            // Match an existing person by LinkedIn URL, else by name at the same company.
            let query = supabase.from('job_contacts').select('id, status, job_id').eq('user_id', MCP_USER_ID);
            query = linkedin ? query.eq('linkedin_url', linkedin)
                : companyId ? query.eq('company_id', companyId).ilike('name', name)
                    : query.is('company_id', null).ilike('name', name);
            const { data: existing, error: findErr } = await query.limit(1).maybeSingle();
            if (findErr) throw findErr;

            if (existing) {
                // Never undo Aamir's decisions: only fill details, keep status.
                const updates = Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== null && !['user_id', 'company_id', 'source'].includes(k) && !(k === 'job_id' && existing.job_id)));
                const { error } = await supabase.from('job_contacts').update({ ...updates, updated_at: new Date().toISOString() }).eq('id', existing.id);
                if (error) throw error;
                results.push({ name, id: existing.id, action: `updated (status ${existing.status})` });
            } else {
                const { data, error } = await supabase.from('job_contacts').insert(row).select('id').single();
                if (error) throw error;
                results.push({ name, id: data.id, action: 'added as suggested' });
            }
        } catch (e) {
            results.push({ name: name ?? '(no name)', action: 'error', error: e instanceof Error ? e.message : String(e) });
        }
    }
    return results;
};

export const listContacts = async (opts: { jobId?: string; company?: string; status?: string; contactId?: string; kind?: string; noJob?: boolean } = {}) => {
    let query = supabase
        .from('job_contacts')
        .select('id, name, title, kind, status, linkedin_url, email, why, evidence_url, job_id, company_id, next_action_on, notes, job_companies(name), jobs(role, company, status), contact_messages(id, channel, purpose, subject, status, sent_at, replied_at, draft, final_text)')
        .eq('user_id', MCP_USER_ID)
        .order('created_at', { ascending: true });
    if (opts.contactId) query = query.eq('id', opts.contactId);
    if (opts.jobId) query = query.eq('job_id', opts.jobId);
    if (opts.noJob) query = query.is('job_id', null);
    if (opts.kind) query = query.in('kind', opts.kind.split(',').map(s => s.trim()));
    if (opts.company) {
        const { data: co } = await supabase.from('job_companies').select('id').eq('user_id', MCP_USER_ID).eq('name_key', companyKey(opts.company)).maybeSingle();
        if (!co) return [];
        query = query.eq('company_id', co.id);
    }
    if (opts.status) query = query.in('status', opts.status.split(',').map(s => s.trim()));
    const { data, error } = await query;
    if (error) throw error;
    return data ?? [];
};

// ---------- Messages ----------

export const addMessageDrafts = async (drafts: unknown) => {
    if (!Array.isArray(drafts) || drafts.length === 0) throw new Error('drafts must be a non-empty array');
    const results: { contact_id: string; id?: string; action: string; error?: string }[] = [];
    for (const raw of drafts as Record<string, unknown>[]) {
        const contactId = str(raw?.contact_id) ?? '';
        try {
            const text = str(raw.draft);
            if (!contactId || !text) throw new Error('each draft needs contact_id and draft');
            if (text.includes('—')) throw new Error('draft contains an em dash; rewrite it with commas or colons');
            const channel = pick(raw.channel, CHANNELS, 'linkedin_message');
            const purpose = pick(raw.purpose, PURPOSES, 'intro');
            const { data: contact, error: cErr } = await supabase.from('job_contacts').select('id').eq('id', contactId).eq('user_id', MCP_USER_ID).maybeSingle();
            if (cErr) throw cErr;
            if (!contact) throw new Error('contact not found');

            // An unsent draft for the same purpose and channel is replaced, a sent one never.
            const { data: existing } = await supabase.from('contact_messages')
                .select('id, status').eq('contact_id', contactId).eq('purpose', purpose).eq('channel', channel).maybeSingle();
            if (existing?.status === 'sent') throw new Error(`a ${purpose} ${channel} was already sent to this person`);
            const row = { user_id: MCP_USER_ID, contact_id: contactId, channel, purpose, subject: str(raw.subject) ?? null, draft: text, final_text: null, updated_at: new Date().toISOString() };
            const { data, error } = existing
                ? await supabase.from('contact_messages').update(row).eq('id', existing.id).select('id').single()
                : await supabase.from('contact_messages').insert(row).select('id').single();
            if (error) throw error;
            results.push({ contact_id: contactId, id: data.id, action: existing ? 'draft replaced' : 'draft added' });
        } catch (e) {
            results.push({ contact_id: contactId, action: 'error', error: e instanceof Error ? e.message : String(e) });
        }
    }
    return results;
};

// ---------- Companies and connections ----------

export const upsertTargetCompanies = async (companies: unknown) => {
    if (!Array.isArray(companies) || companies.length === 0) throw new Error('companies must be a non-empty array');
    if (companies.length > 200) throw new Error('send at most 200 companies per call');
    const results: { name: string; action: string; error?: string }[] = [];
    for (const raw of companies as Record<string, unknown>[]) {
        const name = str(raw?.name);
        try {
            if (!name) throw new Error('each company needs a name');
            const key = companyKey(name);
            const fields: Record<string, unknown> = {
                aliases: Array.isArray(raw.aliases) ? raw.aliases.map(String).filter(Boolean) : undefined,
                careers_url: str(raw.careers_url),
                target_rank: raw.target_rank === undefined || raw.target_rank === null ? undefined : Number(raw.target_rank),
                notes: str(raw.notes),
            };
            const defined = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
            const { data: existing } = await supabase.from('job_companies').select('id').eq('user_id', MCP_USER_ID).eq('name_key', key).maybeSingle();
            const { error } = existing
                ? await supabase.from('job_companies').update({ ...defined, updated_at: new Date().toISOString() }).eq('id', existing.id)
                : await supabase.from('job_companies').insert({ user_id: MCP_USER_ID, name, name_key: key, ...defined });
            if (error) throw error;
            results.push({ name, action: existing ? 'updated' : 'added' });
        } catch (e) {
            results.push({ name: name ?? '(no name)', action: 'error', error: e instanceof Error ? e.message : String(e) });
        }
    }
    return results;
};

export const listConnectionsAt = async (company: string) => {
    const name = str(company);
    if (!name) throw new Error('company is required');
    const keys = new Set([companyKey(name)]);
    const { data: co } = await supabase.from('job_companies').select('aliases').eq('user_id', MCP_USER_ID).eq('name_key', companyKey(name)).maybeSingle();
    for (const a of co?.aliases ?? []) keys.add(companyKey(a));
    const { data, error } = await supabase
        .from('linkedin_connections')
        .select('first_name, last_name, linkedin_url, company, position, connected_on')
        .eq('user_id', MCP_USER_ID)
        .in('company_key', [...keys].filter(Boolean));
    if (error) throw error;
    return data ?? [];
};
