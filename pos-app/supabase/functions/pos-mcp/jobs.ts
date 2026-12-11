// Job Tracker tools for the hosted POS connector: the same records and rules as the app's Job Tracker
// (src/modules/job-tracker). Every query runs as the signed-in user, so row-level security limits it to
// their data. Replies are short plain text, since they're often read aloud.
//
// Nothing here deletes: jobs move to rejected, archived or unavailable instead. Nothing here sends a
// message either; people added here are drafted for by Claude Code on Aamir's Mac (job autopilot).

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

type Db = SupabaseClient;

export const JOB_STATUSES = ['to_review', 'wishlist', 'applied', 'interviewing', 'offer', 'rejected', 'no_reply', 'archived', 'unavailable'] as const;
export type JobStatus = typeof JOB_STATUSES[number];
const STATUS_LABEL: Record<JobStatus, string> = {
  to_review: 'To review', wishlist: 'Wishlist', applied: 'Applied', interviewing: 'Interviewing', offer: 'Offer',
  rejected: 'Rejected', no_reply: 'No reply', archived: 'Archived', unavailable: 'Unavailable',
};
const ACTIVE: JobStatus[] = ['wishlist', 'applied', 'interviewing', 'offer'];
export const CONTACT_KINDS = ['recruiter', 'hiring_manager', 'referrer', 'peer', 'mutual', 'other'] as const;
export const CONTACT_STATUSES = ['suggested', 'confirmed', 'connect_sent', 'connected', 'messaged', 'replied', 'no_reply', 'dismissed'];
const WORK_MODES = ['remote', 'hybrid', 'onsite'];
const EMPLOYMENT_TYPES = ['full-time', 'part-time', 'contract', 'intern'];
const MIN_AD = 200; // same as the app's Add a job form

const fail = (message: string): never => { throw new Error(message); };
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const melbourneDate = (d: Date | string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date(d));
const shortDate = (d: string) => new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', timeZone: 'Australia/Melbourne' }).format(new Date(d));
// For ilike inside an or() filter: commas, brackets and quotes would break the filter, so they become spaces
const like = (s: string) => `%${s.replace(/[,()"]/g, ' ').trim().replace(/[%_]/g, m => `\\${m}`)}%`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ── Links (kept in step with src/modules/job-tracker/addJobUtils.ts) ───────────

const TRACKING_PARAMS = /^(utm_.*|trk|trkInfo|refId|trackingId|ref|src|source|lipi|originalSubdomain|eBP|tracking|cid|gh_src)$/i;

export const normaliseJobUrl = (raw: string): string | null => {
  const input = raw.trim();
  if (!input) return null;
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) return null;
  const host = url.hostname.toLowerCase();
  if (host.endsWith('linkedin.com')) {
    const id = url.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/)?.[1] ?? url.searchParams.get('currentJobId');
    if (id) return `https://www.linkedin.com/jobs/view/${id}/`;
  }
  if (host.includes('seek.com')) {
    const id = url.pathname.match(/\/job\/(\d+)/)?.[1] ?? url.searchParams.get('jobId');
    if (id) return `https://www.seek.com.au/job/${id}`;
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
  return url.toString();
};

const jobUrlKey = (url: string) => (url.match(/linkedin\.com\/jobs\/view\/(\d+)/) ?? url.match(/seek\.com\.au\/job\/(\d+)/))?.[1] ?? null;

export const sourceFromUrl = (url: string) => {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return 'Other'; }
  if (host.endsWith('linkedin.com')) return 'LinkedIn';
  if (host.includes('seek.com')) return 'Seek';
  if (host.includes('indeed.')) return 'Indeed';
  if (host.includes('jora.')) return 'Jora';
  if (host.includes('glassdoor.')) return 'Glassdoor';
  if (host.includes('ethicaljobs.')) return 'EthicalJobs';
  return 'Company site';
};

const normaliseLinkedIn = (url?: string | null) => {
  if (!url) return null;
  const m = url.match(/linkedin\.com\/in\/([^/?#]+)/i);
  return m ? `https://www.linkedin.com/in/${decodeURIComponent(m[1]).toLowerCase()}` : url.trim();
};

// ── Describing ───────────────────────────────────────────────────────────────

interface DocFile { label?: string; path?: string }
interface JobRow {
  id: string; company: string; role: string; status: JobStatus; url: string | null; source: string | null;
  location: string | null; work_mode: string | null; employment_type: string | null; salary_range: string | null;
  fit_score: number | null; fit_verdict: string | null; archetype: string | null; fit_notes: string | null;
  report_path: string | null; report_md: string | null; docs_status: string | null; docs_message: string | null;
  docs_files: DocFile[] | null; docs_plan: string | null; applied_at: string | null; priority: boolean | null;
  notes: string | null; description: string | null; company_id: string | null; created_at: string; updated_at: string;
}
const LIST_COLUMNS = 'id, company, role, status, fit_score, applied_at, docs_status, docs_files, priority, created_at, updated_at';

/** What exists for the CV and cover letter (the brochure is the cover letter). */
const docsState = (j: Pick<JobRow, 'docs_status' | 'docs_files'>) => {
  const labels = (j.docs_files ?? []).map(f => (f.label ?? '').toLowerCase());
  const cv = labels.some(l => l.startsWith('cv'));
  const brochure = labels.some(l => l.includes('brochure') || l.includes('cover'));
  switch (j.docs_status) {
    case 'ready': return cv && brochure ? 'CV and cover letter ready' : cv ? 'CV ready' : brochure ? 'cover letter ready' : 'documents ready';
    case 'waiting_on_you': return 'CV plan waiting for his approval';
    case 'approved': return 'CV plan approved, waiting to build';
    case 'requested': return 'CV plan requested';
    case 'in_progress': return 'CV being built';
    case 'failed': return 'CV build failed';
    default: return 'no CV yet';
  }
};

const describeJob = (j: JobRow) => {
  const bits = [STATUS_LABEL[j.status] ?? j.status];
  if (j.applied_at) bits.push(`applied ${shortDate(j.applied_at)}`);
  if (j.fit_score !== null && j.fit_score !== undefined) bits.push(`fit ${Number(j.fit_score).toFixed(1)}/5`);
  bits.push(docsState(j));
  if (j.priority) bits.push('starred');
  return `- ${j.role} at ${j.company}: ${bits.join(', ')} [job ${j.id}]`;
};

// ── Jobs ─────────────────────────────────────────────────────────────────────

export interface ListJobsArgs {
  status?: JobStatus | 'active' | 'all'; query?: string; days?: number; by?: 'added' | 'updated'; limit?: number;
}

export const listJobs = async (db: Db, a: ListJobsArgs) => {
  const status = a.status ?? 'active';
  let q = db.from('jobs').select(LIST_COLUMNS);
  if (status === 'active') q = q.in('status', ACTIVE);
  else if (status !== 'all') {
    if (!JOB_STATUSES.includes(status)) fail(`status must be one of active, all, ${JOB_STATUSES.join(', ')}`);
    q = q.eq('status', status);
  }
  const column = a.by === 'added' ? 'created_at' : 'updated_at';
  if (a.days) q = q.gte(column, new Date(Date.now() - a.days * 86_400_000).toISOString());
  if (a.query) q = q.or(`company.ilike.${like(a.query)},role.ilike.${like(a.query)}`);
  const { data, error } = await q.order(column, { ascending: false }).limit(a.limit ?? 25);
  if (error) fail(`Couldn't list jobs: ${error.message}`);
  const jobs = (data ?? []) as JobRow[];
  const scope = [
    status === 'active' ? 'active' : status === 'all' ? '' : STATUS_LABEL[status as JobStatus],
    a.query ? `matching "${a.query}"` : '',
    a.days ? `${a.by === 'added' ? 'added' : 'updated'} in the last ${plural(a.days, 'day')}` : '',
  ].filter(Boolean).join(' ');
  if (!jobs.length) return `No ${scope ? `${scope} ` : ''}jobs.`.replace('No  ', 'No ');
  return [`${plural(jobs.length, 'job')}${scope ? ` (${scope})` : ''}:`, ...jobs.map(describeJob)].join('\n');
};

export const getJob = async (db: Db, a: { job_id: string; include_ad?: boolean }) => {
  const { data, error } = await db.from('jobs').select('*').eq('id', a.job_id).maybeSingle();
  if (error) fail(error.message);
  if (!data) fail(`No job with ID ${a.job_id}`);
  const j = data as JobRow;
  const [contacts, queue] = await Promise.all([
    db.from('job_contacts').select('id, name, title, kind, status, contact_messages(status)').eq('job_id', j.id).neq('status', 'dismissed').order('created_at'),
    db.from('job_queue').select('kind, status, message').eq('job_id', j.id).in('status', ['requested', 'in_progress', 'waiting_on_you', 'failed']).order('requested_at', { ascending: false }).limit(5),
  ]);

  const where = [j.location, j.work_mode && j.work_mode !== 'unknown' ? j.work_mode : null, j.employment_type && j.employment_type !== 'unknown' ? j.employment_type : null, j.salary_range].filter(Boolean).join(', ');
  const lines = [
    `${j.role} at ${j.company} [job ${j.id}]`,
    `Status: ${STATUS_LABEL[j.status] ?? j.status}${j.applied_at ? `, applied ${shortDate(j.applied_at)}` : ''}${j.priority ? ', starred' : ''}. Added ${shortDate(j.created_at)}.`,
  ];
  if (where) lines.push(`Where: ${where}`);
  if (j.url) lines.push(`Posting: ${j.url}${j.source ? ` (${j.source})` : ''}`);
  if (j.fit_score !== null || j.fit_verdict) {
    lines.push(`Fit: ${j.fit_score !== null ? `${Number(j.fit_score).toFixed(1)}/5` : 'not scored'}${j.fit_verdict ? `, ${j.fit_verdict}` : ''}${j.archetype ? `, ${j.archetype}` : ''}`);
  }
  if (j.fit_notes) lines.push(`Fit notes: ${j.fit_notes}`);
  lines.push(`Evaluation report: ${j.report_path ?? (j.report_md ? 'saved in POS' : 'none yet')}`);
  lines.push(`Documents: ${docsState(j)}${j.docs_message ? `. ${j.docs_message}` : ''}`);
  for (const f of j.docs_files ?? []) if (f.label) lines.push(`  ${f.label}: ${f.path ?? ''}`);
  if (j.docs_status === 'waiting_on_you' && j.docs_plan) lines.push(`CV plan (approve it in the POS app):\n${j.docs_plan.slice(0, 2500)}${j.docs_plan.length > 2500 ? '…' : ''}`);
  if (j.notes) lines.push(`Notes: ${j.notes}`);

  const people = (contacts.data ?? []) as { id: string; name: string; title: string | null; kind: string; status: string; contact_messages: { status: string }[] }[];
  if (people.length) {
    lines.push(`People (${people.length}):`);
    for (const p of people) {
      const drafts = p.contact_messages.filter(m => m.status === 'draft').length;
      lines.push(`- ${p.name}${p.title ? `, ${p.title}` : ''} (${p.kind.replace('_', ' ')}): ${p.status.replace('_', ' ')}${drafts ? `, ${plural(drafts, 'draft')} ready` : ''} [contact ${p.id}]`);
    }
  } else lines.push('People: none yet.');
  for (const item of queue.data ?? []) {
    lines.push(`Claude work: ${item.kind.replace('_', ' ')} ${item.status.replace(/_/g, ' ')}${item.message ? `: ${item.message}` : ''}`);
  }
  if (a.include_ad) lines.push(j.description ? `The ad:\n${j.description.slice(0, 6000)}` : 'The ad: not saved.');
  else if (!j.description) lines.push('The ad: not saved yet (needed before Create plan).');
  return lines.join('\n');
};

/** Same as the app's Create plan: one queue item the worker on his Mac hands to Claude Code. */
const queuePlan = async (db: Db, userId: string, job: { id: string; status: string; company_id: string | null; description: string | null }) => {
  if (job.status === 'to_review') fail('This role is still to review. Qualify it first (status wishlist), then create the plan.');
  if ((job.description ?? '').trim().length < MIN_AD) fail(`Create plan needs the ad text (at least ${MIN_AD} characters). Add it with update_job (ad), then try again.`);
  const { data: open } = await db.from('job_queue').select('id').eq('job_id', job.id).in('kind', ['create_plan', 'evaluate']).in('status', ['requested', 'in_progress']).limit(1);
  if (open?.length) return 'A plan is already queued for this job.';
  const { error } = await db.from('job_queue').insert({ user_id: userId, kind: 'create_plan', job_id: job.id, company_id: job.company_id });
  if (error) fail(`Couldn't queue the plan: ${error.message}`);
  return 'Plan queued: Claude evaluates it, finds people and writes the CV plan while his Mac is on, then notifies him.';
};

export interface AddJobArgs {
  company: string; role: string; url?: string; ad?: string; source?: string; fit_score?: number; notes?: string;
  location?: string; work_mode?: string; employment_type?: string; salary_range?: string; starred?: boolean;
}

export const addJob = async (db: Db, userId: string, a: AddJobArgs) => {
  const company = a.company.trim();
  const role = a.role.trim();
  if (!company || !role) fail('company and role are required');
  const url = a.url ? normaliseJobUrl(a.url) : null;
  if (a.url && !url) fail(`That link doesn't look like a web address: ${a.url}`);
  if (a.fit_score !== undefined && (a.fit_score < 0 || a.fit_score > 5)) fail('fit_score is out of 5');
  if (a.work_mode && !WORK_MODES.includes(a.work_mode)) fail(`work_mode must be one of ${WORK_MODES.join(', ')}`);
  if (a.employment_type && !EMPLOYMENT_TYPES.includes(a.employment_type)) fail(`employment_type must be one of ${EMPLOYMENT_TYPES.join(', ')}`);

  // Duplicate check, like the app: same posting link, or the same role at the same company when there's no link
  let dupe = db.from('jobs').select('id, company, role, status');
  if (url) {
    const key = jobUrlKey(url);
    dupe = key ? dupe.or(`url.eq."${url}",url.ilike.%${key}%`) : dupe.eq('url', url);
  } else dupe = dupe.ilike('company', company.replace(/[%_]/g, m => `\\${m}`)).ilike('role', role.replace(/[%_]/g, m => `\\${m}`));
  const { data: existing } = await dupe.limit(1);
  if (existing?.length) {
    const e = existing[0];
    return `Already in the tracker: ${e.role} at ${e.company} (${STATUS_LABEL[e.status as JobStatus] ?? e.status}). Nothing added. [job ${e.id}]`;
  }

  const { data, error } = await db.from('jobs').insert({
    user_id: userId,
    company, role, url,
    description: a.ad?.trim() || null,
    source: a.source?.trim() || (url ? sourceFromUrl(url) : null),
    status: 'to_review', // roles Claude adds wait for him to qualify them (to wishlist) or pass
    priority: a.starred ?? false,
    notes: a.notes?.trim() || null,
    location: a.location?.trim() || null,
    work_mode: a.work_mode ?? 'unknown',
    employment_type: a.employment_type ?? 'unknown',
    salary_range: a.salary_range?.trim() || null,
    ...(a.fit_score !== undefined ? { fit_score: Math.round(a.fit_score * 10) / 10, fit_updated_at: new Date().toISOString() } : {}),
  }).select('id').single();
  if (error) fail(`Couldn't add the job: ${error.message}`);
  const lines = [`Added ${role} at ${company} to To review. [job ${data!.id}]`];
  if (!url) lines.push('No posting link saved; add one with update_job when he has it.');
  return lines.join(' ');
};

export interface UpdateJobArgs {
  job_id: string; status?: JobStatus; applied_on?: string; notes?: string; ad?: string; url?: string; starred?: boolean; create_plan?: boolean;
}

export const updateJob = async (db: Db, userId: string, a: UpdateJobArgs) => {
  const { data: current, error: readErr } = await db.from('jobs').select('id, company, role, status, notes, description, company_id, applied_at').eq('id', a.job_id).maybeSingle();
  if (readErr) fail(readErr.message);
  if (!current) fail(`No job with ID ${a.job_id}`);

  const patch: Record<string, unknown> = {};
  if (a.status !== undefined) {
    if (!JOB_STATUSES.includes(a.status)) fail(`status must be one of ${JOB_STATUSES.join(', ')}`);
    patch.status = a.status;
  }
  if (a.applied_on !== undefined) {
    if (!isDate(a.applied_on)) fail('applied_on must be YYYY-MM-DD');
    if (a.applied_on > melbourneDate(new Date())) fail("applied_on can't be in the future");
    patch.applied_at = `${a.applied_on}T12:00:00+10:00`; // midday Melbourne, so the date never slips a day
    if (!a.status && current!.status === 'wishlist') patch.status = 'applied';
  }
  if (a.notes?.trim()) {
    const stamp = shortDate(new Date().toISOString());
    patch.notes = current!.notes ? `${current!.notes}\n\n${stamp}: ${a.notes.trim()}` : `${stamp}: ${a.notes.trim()}`;
  }
  if (a.ad?.trim()) patch.description = a.ad.trim();
  if (a.url !== undefined) {
    const url = normaliseJobUrl(a.url);
    if (!url) fail(`That link doesn't look like a web address: ${a.url}`);
    patch.url = url;
  }
  if (a.starred !== undefined) patch.priority = a.starred;
  if (!Object.keys(patch).length && !a.create_plan) fail('Nothing to change');

  let updated = current!;
  if (Object.keys(patch).length) {
    patch.updated_at = new Date().toISOString();
    const { data, error } = await db.from('jobs').update(patch).eq('id', a.job_id).select('id, company, role, status, notes, description, company_id, applied_at').single();
    if (error) fail(error.message);
    updated = data!;
  }
  const changes = [
    patch.status ? `status ${STATUS_LABEL[updated.status as JobStatus]}` : '',
    updated.applied_at && (patch.status === 'applied' || patch.applied_at) ? `applied ${shortDate(updated.applied_at)}` : '',
    patch.notes ? 'note added' : '',
    patch.description ? 'ad saved' : '',
    patch.url ? 'link saved' : '',
    patch.priority !== undefined ? (patch.priority ? 'starred' : 'unstarred') : '',
  ].filter(Boolean);
  const lines = [`${updated.role} at ${updated.company}${changes.length ? `: ${changes.join(', ')}` : ''}.`];
  if (a.create_plan) lines.push(await queuePlan(db, userId, updated));
  return lines.join(' ');
};

// ── People (the Networking page) ─────────────────────────────────────────────
// A person can belong to a job, a company (or recruitment agency), or neither.

const findCompanyId = async (db: Db, name: string) => {
  const { data: key } = await db.rpc('job_company_key', { name });
  if (!key) return null;
  const { data } = await db.from('job_companies').select('id').eq('name_key', key).maybeSingle();
  return (data?.id as string | undefined) ?? null;
};

const ensureCompanyId = async (db: Db, userId: string, name: string) => {
  const existing = await findCompanyId(db, name);
  if (existing) return existing;
  const { data: key } = await db.rpc('job_company_key', { name });
  if (!key) return null;
  const { data, error } = await db.from('job_companies').insert({ user_id: userId, name: name.trim(), name_key: key }).select('id').single();
  if (error) fail(`Couldn't add the company: ${error.message}`);
  return data!.id as string;
};

type ContactRow = {
  id: string; name: string; title: string | null; kind: string; status: string; next_action_on: string | null; notes: string | null;
  job_companies: { name: string } | null; jobs: { role: string; company: string } | null; contact_messages: { status: string }[];
};
const CONTACT_SELECT = 'id, name, title, kind, status, next_action_on, notes, job_companies(name), jobs(role, company), contact_messages(status)';

const describeContact = (p: ContactRow, today: string) => {
  const drafts = p.contact_messages.filter(m => m.status === 'draft').length;
  const bits = [p.status.replace('_', ' ')];
  if (drafts) bits.push(`${plural(drafts, 'draft')} ready`);
  if (p.next_action_on && p.next_action_on <= today && ['messaged', 'connect_sent'].includes(p.status)) bits.push('follow-up due');
  const where = [p.title, p.job_companies?.name ?? p.jobs?.company].filter(Boolean).join(', ');
  const job = p.jobs ? `, for ${p.jobs.role}` : '';
  return `- ${p.name}${where ? `, ${where}` : ''} (${p.kind.replace('_', ' ')}${job}): ${bits.join(', ')} [contact ${p.id}]`;
};

export interface ListContactsArgs { job_id?: string; company?: string; kind?: string; status?: string; query?: string; no_job?: boolean; limit?: number }

export const listContacts = async (db: Db, a: ListContactsArgs) => {
  let q = db.from('job_contacts').select(CONTACT_SELECT);
  if (a.job_id) q = q.eq('job_id', a.job_id);
  if (a.no_job) q = q.is('job_id', null);
  if (a.company) {
    const companyId = await findCompanyId(db, a.company);
    if (!companyId) return `No company called "${a.company}" in the tracker.`;
    q = q.eq('company_id', companyId);
  }
  if (a.kind) {
    const kinds = a.kind.split(',').map(s => s.trim()).filter(Boolean);
    if (kinds.some(k => !(CONTACT_KINDS as readonly string[]).includes(k))) fail(`kind must be from ${CONTACT_KINDS.join(', ')}`);
    q = q.in('kind', kinds);
  }
  if (a.status) {
    const statuses = a.status.split(',').map(s => s.trim()).filter(Boolean);
    if (statuses.some(s => !CONTACT_STATUSES.includes(s))) fail(`status must be from ${CONTACT_STATUSES.join(', ')}`);
    q = q.in('status', statuses);
  } else q = q.neq('status', 'dismissed');
  if (a.query) q = q.or(`name.ilike.${like(a.query)},title.ilike.${like(a.query)}`);
  const { data, error } = await q.order('status_changed_at', { ascending: false }).limit(a.limit ?? 30);
  if (error) fail(`Couldn't list people: ${error.message}`);
  const rows = (data ?? []) as unknown as ContactRow[];
  if (!rows.length) return 'No people found.';
  const today = melbourneDate(new Date());
  return [`${rows.length === 1 ? '1 person' : `${rows.length} people`}:`, ...rows.map(p => describeContact(p, today))].join('\n');
};

export interface AddContactArgs {
  name: string; kind: typeof CONTACT_KINDS[number]; job_id?: string; company?: string; title?: string;
  linkedin_url?: string; email?: string; why?: string; evidence_url?: string; notes?: string; draft_message?: boolean;
}

export const addContact = async (db: Db, userId: string, a: AddContactArgs) => {
  if (!CONTACT_KINDS.includes(a.kind)) fail(`kind must be one of ${CONTACT_KINDS.join(', ')}`);
  const name = a.name.trim();
  let companyId: string | null = null;
  let label = 'his network';
  if (a.job_id) {
    const { data: job } = await db.from('jobs').select('company, role, company_id').eq('id', a.job_id).maybeSingle();
    if (!job) fail(`No job with ID ${a.job_id}`);
    companyId = job!.company_id;
    label = `${job!.role} at ${job!.company}`;
  } else if (a.company?.trim()) {
    companyId = await ensureCompanyId(db, userId, a.company);
    label = `his network (${a.company.trim()})`;
  }

  // The same person twice: by LinkedIn profile, or by name at the same company
  const linkedin = normaliseLinkedIn(a.linkedin_url);
  let dupe = db.from('job_contacts').select('id, status');
  dupe = linkedin ? dupe.eq('linkedin_url', linkedin) : companyId ? dupe.eq('company_id', companyId).ilike('name', name) : dupe.is('company_id', null).ilike('name', name);
  const { data: existing } = await dupe.limit(1);
  if (existing?.length) return `${name} is already in his network (${existing[0].status.replace('_', ' ')}). Nothing added. [contact ${existing[0].id}]`;

  const draft = a.draft_message ?? false;
  const { data, error } = await db.from('job_contacts').insert({
    user_id: userId,
    company_id: companyId,
    job_id: a.job_id ?? null,
    name,
    title: a.title?.trim() || null,
    kind: a.kind,
    linkedin_url: linkedin,
    email: a.email?.trim() || null,
    why: a.why?.trim() || null,
    evidence_url: a.evidence_url?.trim() || null,
    notes: a.notes?.trim() || null,
    source: a.evidence_url ? 'claude_research' : 'manual',
    // Confirmed queues their first message on his Mac (database trigger); suggested waits for him in Networking
    status: draft ? 'confirmed' : 'suggested',
  }).select('id').single();
  if (error) fail(`Couldn't add them: ${error.message}`);
  return `Added ${name} (${a.kind.replace('_', ' ')}) to ${label}.${draft ? ' Claude will draft their first message while his Mac is on.' : ' He can press Reach out in Networking to get a draft.'} [contact ${data!.id}]`;
};

export interface UpdateContactArgs {
  contact_id: string; status?: string; notes?: string; follow_up_on?: string | null; title?: string; email?: string; linkedin_url?: string;
  kind?: typeof CONTACT_KINDS[number]; job_id?: string | null;
}

export const updateContact = async (db: Db, a: UpdateContactArgs) => {
  const { data: current } = await db.from('job_contacts').select('id, name, notes').eq('id', a.contact_id).maybeSingle();
  if (!current) fail(`No person with ID ${a.contact_id}`);
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {};
  if (a.status !== undefined) {
    if (!CONTACT_STATUSES.includes(a.status)) fail(`status must be one of ${CONTACT_STATUSES.join(', ')}`);
    patch.status = a.status;
    patch.status_changed_at = now;
    // Same reminders as the app: check a request in 5 days, follow up a message in 7
    if (a.follow_up_on === undefined) {
      const days = a.status === 'connect_sent' ? 5 : a.status === 'messaged' ? 7 : null;
      patch.next_action_on = days ? melbourneDate(new Date(Date.now() + days * 86_400_000)) : null;
    }
  }
  if (a.follow_up_on !== undefined) {
    if (a.follow_up_on !== null && !isDate(a.follow_up_on)) fail('follow_up_on must be YYYY-MM-DD, or null to clear it');
    patch.next_action_on = a.follow_up_on;
  }
  if (a.notes?.trim()) {
    const stamp = shortDate(now);
    patch.notes = current!.notes ? `${current!.notes}\n\n${stamp}: ${a.notes.trim()}` : `${stamp}: ${a.notes.trim()}`;
  }
  if (a.title !== undefined) patch.title = a.title.trim() || null;
  if (a.email !== undefined) patch.email = a.email.trim() || null;
  if (a.linkedin_url !== undefined) patch.linkedin_url = normaliseLinkedIn(a.linkedin_url);
  if (a.kind !== undefined) {
    if (!CONTACT_KINDS.includes(a.kind)) fail(`kind must be one of ${CONTACT_KINDS.join(', ')}`);
    patch.kind = a.kind;
  }
  if (a.job_id !== undefined) patch.job_id = a.job_id;
  if (!Object.keys(patch).length) fail('Nothing to change');
  patch.updated_at = now;
  const { error } = await db.from('job_contacts').update(patch).eq('id', a.contact_id);
  if (error) fail(error.code === '23505' ? 'Someone else already has that LinkedIn profile.' : error.message);
  const { data: row } = await db.from('job_contacts').select(CONTACT_SELECT).eq('id', a.contact_id).single();
  return `Updated: ${describeContact(row as unknown as ContactRow, melbourneDate(new Date())).slice(2)}`;
};
