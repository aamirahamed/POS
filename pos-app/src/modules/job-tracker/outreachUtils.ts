// Types and pure helpers for job outreach (tested in outreach.test.ts).
// Data access lives in outreach.ts.

export type ContactKind = 'hiring_manager' | 'recruiter' | 'referrer' | 'peer' | 'mutual' | 'other';
export type ContactStatus = 'suggested' | 'confirmed' | 'connect_sent' | 'connected' | 'messaged' | 'replied' | 'no_reply' | 'dismissed';
export type MessageChannel = 'linkedin_message' | 'email';
export type MessagePurpose = 'intro' | 'follow_up_1' | 'follow_up_2';
export type QueueKind = 'create_plan' | 'evaluate' | 'find_people' | 'draft_intro' | 'draft_followup' | 'gambit_company';
export type QueueStatus = 'requested' | 'in_progress' | 'waiting_on_you' | 'ready' | 'failed';

export interface ContactMessage {
    id: string;
    contact_id: string;
    channel: MessageChannel;
    purpose: MessagePurpose;
    subject: string | null;
    draft: string;
    final_text: string | null;
    status: 'draft' | 'sent';
    sent_at: string | null;
    replied_at: string | null;
    created_at: string;
}

export interface Contact {
    id: string;
    company_id: string | null;
    job_id: string | null;
    name: string;
    title: string | null;
    kind: ContactKind;
    linkedin_url: string | null;
    email: string | null;
    source: 'claude_research' | 'linkedin_connection' | 'manual';
    evidence_url: string | null;
    why: string | null;
    status: ContactStatus;
    next_action_on: string | null;
    status_changed_at: string;
    notes: string | null;
    created_at: string;
    contact_messages: ContactMessage[];
}

export interface Company {
    id: string;
    name: string;
    name_key: string;
    aliases: string[];
    careers_url: string | null;
    target_rank: number | null;
    target_status: 'not_started' | 'researching' | 'outreach' | 'paused';
    notes: string | null;
}

export interface QueueItem {
    id: string;
    kind: QueueKind;
    status: QueueStatus;
    job_id: string | null;
    company_id: string | null;
    contact_id: string | null;
    note: string | null;
    message: string | null;
    requested_at: string;
    updated_at: string;
}

export interface Connection {
    id: string;
    first_name: string | null;
    last_name: string | null;
    linkedin_url: string | null;
    company: string | null;
    company_key: string | null;
    position: string | null;
    connected_on: string | null;
}

export const KIND_LABEL: Record<ContactKind, string> = {
    hiring_manager: 'Hiring manager',
    recruiter: 'Recruiter',
    referrer: 'Referrer',
    peer: 'In the team',
    mutual: 'You know them',
    other: 'Other',
};

export const STATUS_LABEL: Record<ContactStatus, { label: string; tone: string }> = {
    suggested: { label: 'Suggested', tone: 'bg-amber-900/30 text-amber-300 border-amber-700/30' },
    confirmed: { label: 'To contact', tone: 'bg-blue-900/30 text-blue-300 border-blue-700/30' },
    connect_sent: { label: 'Request sent', tone: 'bg-sky-900/30 text-sky-300 border-sky-700/30' },
    connected: { label: 'Connected', tone: 'bg-violet-900/30 text-violet-300 border-violet-700/30' },
    messaged: { label: 'Messaged', tone: 'bg-indigo-900/30 text-indigo-300 border-indigo-700/30' },
    replied: { label: 'Replied', tone: 'bg-emerald-900/30 text-emerald-300 border-emerald-700/30' },
    no_reply: { label: 'No reply', tone: 'bg-[#1A1F2B] text-slate-400 border-slate-700/30' },
    dismissed: { label: 'Dismissed', tone: 'bg-[#1A1F2B] text-slate-500 border-slate-700/30' },
};

export const QUEUE_TEXT: Record<QueueKind, string> = {
    create_plan: 'Create plan',
    evaluate: 'Evaluation',
    find_people: 'Find people',
    draft_intro: 'Draft messages',
    draft_followup: 'Draft follow-ups',
    gambit_company: 'Start outreach',
};

export const WEEKLY_GOAL = 20;
const DAY = 24 * 60 * 60 * 1000;

// ---------- Pure helpers (tested) ----------

// Same rule as the database function job_company_key and the MCP server.
export const companyKey = (name: string | null | undefined) => (name ?? '')
    .toLowerCase()
    .replace(/\b(pty|ltd|limited|inc|llc|plc|co|corp|corporation|group|holdings|australia|aust)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export const normaliseLinkedIn = (url?: string | null) => {
    if (!url) return null;
    const m = url.match(/linkedin\.com\/in\/([^/?#]+)/i);
    return m ? `https://www.linkedin.com/in/${decodeURIComponent(m[1]).toLowerCase()}` : url.trim();
};

// Splits one CSV line, honouring quoted fields with commas and doubled quotes.
const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quoted) {
            if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
            else if (ch === '"') quoted = false;
            else cur += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') { out.push(cur); cur = ''; }
        else cur += ch;
    }
    out.push(cur);
    return out.map(s => s.trim());
};

// LinkedIn's "Connections.csv" starts with a few lines of notes before the header row.
const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
const parseConnectedOn = (value: string) => {
    const m = value.match(/^(\d{1,2})\s+([A-Za-z]{3})\w*\s+(\d{4})$/);
    if (!m) return null;
    const month = MONTHS[m[2].toLowerCase()];
    return month ? `${m[3]}-${month}-${m[1].padStart(2, '0')}` : null;
};

export interface ParsedConnection {
    first_name: string | null;
    last_name: string | null;
    linkedin_url: string | null;
    email: string | null;
    company: string | null;
    company_key: string | null;
    position: string | null;
    connected_on: string | null;
}

export const parseLinkedInConnections = (text: string): ParsedConnection[] => {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    const headerAt = lines.findIndex(l => /first name/i.test(l) && /last name/i.test(l));
    if (headerAt === -1) throw new Error('This does not look like LinkedIn\'s Connections.csv (no "First Name, Last Name" header).');
    const header = splitCsvLine(lines[headerAt]).map(h => h.toLowerCase());
    const col = (name: string) => header.indexOf(name);
    const idx = {
        first: col('first name'), last: col('last name'), url: col('url'), email: col('email address'),
        company: col('company'), position: col('position'), on: col('connected on'),
    };
    const get = (cells: string[], i: number) => (i >= 0 && cells[i] ? cells[i] : null);
    return lines.slice(headerAt + 1)
        .filter(l => l.trim() !== '')
        .map(l => {
            const cells = splitCsvLine(l);
            const company = get(cells, idx.company);
            const on = get(cells, idx.on);
            return {
                first_name: get(cells, idx.first),
                last_name: get(cells, idx.last),
                linkedin_url: normaliseLinkedIn(get(cells, idx.url)),
                email: get(cells, idx.email),
                company,
                company_key: company ? companyKey(company) || null : null,
                position: get(cells, idx.position),
                connected_on: on ? parseConnectedOn(on) : null,
            };
        })
        .filter(c => c.first_name || c.last_name);
};

// Monday 00:00 local time of the week containing `now`.
export const weekStart = (now: Date) => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    const offset = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - offset);
    return d;
};

const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const daysFromNow = (days: number, now = new Date()) => isoDate(new Date(now.getTime() + days * DAY));

// The draft to show next for a person, given where they are in the flow.
export const currentDraft = (c: Pick<Contact, 'status' | 'email' | 'contact_messages'>): ContactMessage | null => {
    const unsent = c.contact_messages.filter(m => m.status === 'draft');
    if (unsent.length === 0) return null;
    const order: MessagePurpose[] = ['intro', 'follow_up_1', 'follow_up_2'];
    unsent.sort((a, b) => order.indexOf(a.purpose) - order.indexOf(b.purpose));
    // A LinkedIn message can only go once the connection request is accepted.
    const ready = unsent.find(m => m.channel === 'email' || !['suggested', 'confirmed', 'connect_sent'].includes(c.status));
    return ready ?? unsent[0];
};

export const messageText = (m: ContactMessage) => m.final_text ?? m.draft;
