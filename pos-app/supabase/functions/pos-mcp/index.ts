// Supabase Edge Function: pos-mcp
// The hosted POS connector for Claude's mobile apps and Apple Watch (remote MCP over Streamable HTTP).
// Sign-in: Supabase Auth's OAuth 2.1 server. Claude discovers it from the 401 challenge, registers itself,
// and Aamir approves it once on the app's consent page (/oauth/consent). Every request then carries his
// token, and every query runs as him under row-level security; there is no service key in here.
// Tools: ./tools.ts (to-dos) and ./jobs.ts (Job Tracker). Placement rules: agent-rules/task-placement.md (synced to _shared/taskRules.ts).

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.4.0';
import { pipeline } from 'npm:@supabase/middleware@1.0.0';
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@1.10.0';
import { z } from 'npm:zod@4';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { TASK_PLACEMENT_RULES } from '../_shared/taskRules.ts';
import { addTask, listTasks, mapOutline, needsYou, project, search, updateTask } from './tools.ts';
import { addContact, addJob, approvePlan, CONTACT_KINDS, CONTACT_STATUSES, DOC_KINDS, getDocument, getJob, getSettings, JOB_STATUSES, listContacts, listJobs, updateContact, updateJob } from './jobs.ts';

const PROJECT_URL = 'https://iykdzhvlgraafoalzlbf.supabase.co';

// withSupabase looks for the newer publishable keys; projects that only have the classic anon key pass it
// in. Either way it's the public key: what limits access is the user's own token and row-level security.
const hasPublishableKey = !!(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY'));
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
const supabaseEnv = !hasPublishableKey && anonKey ? { env: { publishableKeys: { default: anonKey } } } : {};

const INSTRUCTIONS = `POS is Aamir's personal operating system. His to-dos are tasks in his Life Map: each task sits in a milestone, inside a project, inside a domain.
He often uses this by voice on his phone or Apple Watch: keep replies short and spoken-friendly, and don't read out IDs.
Today's list is the tasks he picked for today plus anything due today. Dates are Melbourne time.

Job Tracker: his job search. Each job has a status: to_review (found by Claude, waiting for him), wishlist (qualified, not applied yet), applied, interviewing, offer, rejected, no_reply (applied and went quiet), archived (he dropped or passed on it) or unavailable (the ad closed). Roles you add land in to_review for him to review. When he likes one, he qualifies it (status wishlist); when he doesn't, he passes (archived). Only qualified roles get a plan: "Create plan" (create_plan on update_job, same as the app's button) queues Claude Code on his Mac to evaluate the role, find people and write a CV and cover letter plan; it needs the ad text. Each job has a plan status: none, queued, awaiting_approval, approved, building, ready or failed. A plan awaiting approval can be approved with approve_plan (same as his Approve button in the app), unless auto-approve is on (get_settings), in which case plans you queue build by themselves. When the plan status is ready, the CV, cover letter PDF and cover letter text are stored in POS: get_document gives each one's sha256 and a download link that expires in 15 minutes (and the letter's text). You may fill an application form with them, but never submit it: he reviews and presses Submit himself. Only mark a job applied when he says he applied. Jobs are never deleted.

Networking: everyone in his job search (recruiters, hiring managers, referrers, peers, people he knows), with or without a job or company. People you find go in as suggested for him to confirm; people he asks you to add or message can be confirmed straight away (draft_message), which queues Claude on his Mac to draft their first message. Claude never contacts anyone: he sends every message himself, then you can record it (update_contact status messaged).

${TASK_PLACEMENT_RULES}`;

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const run = async (fn: () => Promise<string>) => {
  try {
    return text(await fn());
  } catch (e) {
    return { ...text(e instanceof Error ? e.message : String(e)), isError: true };
  }
};

const buildServer = (db: SupabaseClient, userId: string) => {
  const server = new McpServer({ name: 'pos', version: '1.0.0' }, { instructions: INSTRUCTIONS });
  const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  server.registerTool('list_tasks', {
    title: 'List tasks',
    description: "Lists to-dos. Views: today (picked for today or due today, in the order he set, most important first; the default), overdue, upcoming (due in the next `days` days), open (everything not done), recent (added in the last `days` days), done (finished in the last `days` days).",
    inputSchema: z.object({
      view: z.enum(['today', 'overdue', 'upcoming', 'open', 'recent', 'done']).optional(),
      days: z.number().int().min(1).max(90).optional().describe('Window for upcoming, recent and done (default 7).'),
      project_id: z.string().optional(),
      query: z.string().optional().describe('Only tasks whose text contains this.'),
    }),
    annotations: read,
  }, a => run(() => listTasks(db, a)));

  server.registerTool('get_map_outline', {
    title: 'Map outline',
    description: 'Lists every domain, project and milestone with their IDs and open task counts. Use it to choose where a new task goes.',
    inputSchema: z.object({}),
    annotations: read,
  }, () => run(() => mapOutline(db)));

  server.registerTool('search', {
    title: 'Search',
    description: 'Finds projects, milestones and tasks by name.',
    inputSchema: z.object({ query: z.string().min(2) }),
    annotations: read,
  }, a => run(() => search(db, a.query)));

  server.registerTool('get_project', {
    title: 'Project details',
    description: "A project's milestones and their open tasks.",
    inputSchema: z.object({ project_id: z.string() }),
    annotations: read,
  }, a => run(() => project(db, a.project_id)));

  server.registerTool('needs_you', {
    title: 'Needs you',
    description: "What's waiting on Aamir: blocked tasks, open decisions and overdue tasks.",
    inputSchema: z.object({}),
    annotations: read,
  }, () => run(() => needsYou(db)));

  server.registerTool('add_task', {
    title: 'Add task',
    description: 'Adds a to-do. Give an existing milestone_id; or a project_id with new_milestone; or a domain_id with new_project and new_milestone (missing homes are created, same-named ones reused). Follow the placement rules in the server instructions, and tell him where it went.',
    inputSchema: z.object({
      text: z.string().min(2).describe('Starts with a verb, specific, under about 12 words.'),
      milestone_id: z.string().optional(),
      project_id: z.string().optional(),
      domain_id: z.string().optional(),
      new_project: z.string().optional(),
      new_milestone: z.string().optional(),
      due_on: z.string().optional().describe('YYYY-MM-DD, only when he gives a date.'),
      priority: z.enum(['low', 'medium', 'high']).optional(),
      notes: z.string().optional(),
      type: z.enum(['task', 'decision', 'idea', 'bug']).optional(),
    }),
    annotations: write,
  }, a => run(() => addTask(db, a)));

  server.registerTool('update_task', {
    title: 'Update task',
    description: "Changes a to-do: mark it done (done: true) or reopen it, put it on or take it off Today, set or clear the due date, rename, set priority, add notes, or move it to another milestone. Mark irrelevant tasks status 'dropped' rather than deleting.",
    inputSchema: z.object({
      task_id: z.string(),
      done: z.boolean().optional(),
      status: z.enum(['not_started', 'in_progress', 'blocked', 'parked', 'done', 'dropped']).optional(),
      today: z.boolean().optional(),
      due_on: z.string().nullable().optional().describe('YYYY-MM-DD, or null to clear.'),
      text: z.string().optional(),
      priority: z.enum(['low', 'medium', 'high']).nullable().optional(),
      notes: z.string().optional(),
      move_to_milestone_id: z.string().optional(),
    }),
    annotations: write,
  }, a => run(() => updateTask(db, a)));

  // ── Job Tracker ──
  server.registerTool('list_jobs', {
    title: 'List jobs',
    description: "Lists jobs in his Job Tracker with status, applied date, fit score (out of 5) and whether a CV and cover letter exist. Default: active jobs (wishlist, applied, interviewing, offer), most recently updated first. status to_review lists the roles waiting for his review.",
    inputSchema: z.object({
      status: z.enum(['active', 'all', ...JOB_STATUSES]).optional(),
      query: z.string().optional().describe('Only jobs whose company or role contains this.'),
      days: z.number().int().min(1).max(365).optional().describe('Only jobs added or updated in the last N days (see by).'),
      by: z.enum(['added', 'updated']).optional().describe('Which date days and the sort use (default updated).'),
      limit: z.number().int().min(1).max(100).optional(),
      documents_ready: z.boolean().optional().describe('Only jobs whose plan status is ready (CV and cover letter stored in POS).'),
    }),
    annotations: read,
  }, a => run(() => listJobs(db, a)));

  server.registerTool('get_job', {
    title: 'Job details',
    description: 'One job in full: status, posting link, fit and evaluation report, plan status and summary (and the full plan when it awaits approval), stored documents with size and sha256, the auto-approve setting, notes, the people linked to it and any Claude work in progress. include_ad adds the ad text.',
    inputSchema: z.object({ job_id: z.string(), include_ad: z.boolean().optional() }),
    annotations: read,
  }, a => run(() => getJob(db, a)));

  server.registerTool('add_job', {
    title: 'Add job',
    description: "Adds a role for him to review: it lands in to_review, never further. Skips it if the same posting or the same role at the same company is already there. Include the ad text when you have it, so a plan can be built once he qualifies the role.",
    inputSchema: z.object({
      company: z.string().min(1),
      role: z.string().min(1),
      url: z.string().optional().describe('The posting link; tracking bits are stripped.'),
      ad: z.string().optional().describe('The job ad text.'),
      source: z.string().optional().describe('Where he found it, e.g. LinkedIn, Seek, Company site, Referral. Guessed from the link if left out.'),
      fit_score: z.number().min(0).max(5).optional().describe('Only if he or an evaluation gives one, out of 5.'),
      notes: z.string().optional(),
      location: z.string().optional(),
      work_mode: z.enum(['remote', 'hybrid', 'onsite']).optional(),
      employment_type: z.enum(['full-time', 'part-time', 'contract', 'intern']).optional(),
      salary_range: z.string().optional(),
      starred: z.boolean().optional(),
    }),
    annotations: write,
  }, a => run(() => addJob(db, userId, a)));

  server.registerTool('update_job', {
    title: 'Update job',
    description: "Changes a job: status (qualify a to_review role with wishlist, pass with archived), the date he applied (applied_on; moves a wishlist job to applied), a note (added with today's date, never replacing earlier notes), the ad text, the posting link, the star, or create_plan: true to queue Create plan (qualified roles only; can go with status wishlist in the same call). No deleting: use status rejected, archived or unavailable.",
    inputSchema: z.object({
      job_id: z.string(),
      status: z.enum(JOB_STATUSES).optional(),
      applied_on: z.string().optional().describe('YYYY-MM-DD. Setting status applied without it uses today.'),
      notes: z.string().optional().describe('A note to add.'),
      ad: z.string().optional().describe('The job ad text, if it was missing.'),
      url: z.string().optional(),
      starred: z.boolean().optional(),
      create_plan: z.boolean().optional(),
    }),
    annotations: write,
  }, a => run(() => updateJob(db, userId, a)));

  server.registerTool('approve_plan', {
    title: 'Approve plan',
    description: "Approves a job's CV and cover letter plan, exactly like his Approve button: marks it approved and queues the build on his Mac. Only works when the plan status is awaiting_approval; otherwise it says the current status and changes nothing (approving twice never builds twice). note is added to the job's notes.",
    inputSchema: z.object({ job_id: z.string(), note: z.string().optional() }),
    annotations: { ...write, idempotentHint: true },
  }, a => run(() => approvePlan(db, a)));

  server.registerTool('get_document', {
    title: 'Get document',
    description: "A built document stored in POS for a job: kind cv, cover_letter_pdf or cover_letter_text. Returns filename, size_bytes, sha256, content_type and a signed download link that expires in 15 minutes; for cover_letter_text also the text itself, to paste into a form. Check the download against sha256 before attaching it. Pass include_content true when you can't download from download_url; the file then comes back as content_base64 (the last line of the answer; files up to 5 MB, verified against sha256 on the server). Decode it, check it against sha256, and attach that file. Never submit an application.",
    inputSchema: z.object({
      job_id: z.string(),
      kind: z.enum(DOC_KINDS),
      include_content: z.boolean().optional().describe('Return the whole file as content_base64 (up to 5 MB). Default false.'),
    }),
    annotations: read,
  }, a => run(() => getDocument(db, a)));

  server.registerTool('get_settings', {
    title: 'Job Tracker settings',
    description: 'Whether plans Claude starts through MCP are auto-approved (then no approve_plan is needed). He changes it in the app.',
    inputSchema: z.object({}),
    annotations: read,
  }, () => run(() => getSettings(db)));

  server.registerTool('list_contacts', {
    title: 'List people',
    description: "People in his network (recruiters, hiring managers, referrers, peers, people he knows) with where things stand: suggested, confirmed, connect_sent, connected, messaged, replied, no_reply. Filter by job, company, kind, name or no_job. Dismissed people are hidden unless asked for.",
    inputSchema: z.object({
      job_id: z.string().optional(),
      company: z.string().optional(),
      kind: z.string().optional().describe(`One kind or a comma-separated list: ${CONTACT_KINDS.join(', ')}.`),
      query: z.string().optional().describe('Name or title contains this.'),
      no_job: z.boolean().optional().describe('Only people not tied to a job.'),
      status: z.string().optional().describe('One status or a comma-separated list.'),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    annotations: read,
  }, a => run(() => listContacts(db, a)));

  server.registerTool('add_contact', {
    title: 'Add person',
    description: "Adds a person to his network: for a job (job_id), at a company or recruitment agency (company, added if new), or neither. Skips someone already there. They go in as suggested for him to confirm in Networking; draft_message: true (only when he asks to message them) confirms them and queues their first draft on his Mac. Never guess an email address.",
    inputSchema: z.object({
      name: z.string().min(1),
      kind: z.enum(CONTACT_KINDS),
      job_id: z.string().optional(),
      company: z.string().optional(),
      title: z.string().optional(),
      linkedin_url: z.string().optional(),
      email: z.string().optional().describe('Only one he gives or that is published.'),
      why: z.string().optional().describe('One line on why this person.'),
      evidence_url: z.string().optional().describe('The public page that shows their role, when you found them.'),
      notes: z.string().optional(),
      draft_message: z.boolean().optional(),
    }),
    annotations: write,
  }, a => run(() => addContact(db, userId, a)));

  server.registerTool('update_contact', {
    title: 'Update person',
    description: "Records what happened with a person, as he tells you: status (confirmed = reach out, which queues a draft; connect_sent; connected; messaged, which sets a follow-up in 7 days; replied; no_reply; dismissed), a note (added with today's date), the follow-up date, their details, or the job they're linked to (job_id, or null to unlink). Never mark something sent unless he says he sent it.",
    inputSchema: z.object({
      contact_id: z.string(),
      status: z.enum(CONTACT_STATUSES as [string, ...string[]]).optional(),
      notes: z.string().optional().describe('A note to add.'),
      follow_up_on: z.string().nullable().optional().describe('YYYY-MM-DD, or null to clear.'),
      title: z.string().optional(),
      email: z.string().optional(),
      linkedin_url: z.string().optional(),
      kind: z.enum(CONTACT_KINDS).optional(),
      job_id: z.string().nullable().optional(),
    }),
    annotations: write,
  }, a => run(() => updateContact(db, a)));

  return server;
};

Deno.serve(pipeline([
  withOAuthProtectedResource({
    resourceServer: `${PROJECT_URL}/functions/v1/pos-mcp`,
    authorizationServer: `${PROJECT_URL}/auth/v1`,
  }),
  withSupabase({ auth: 'user', ...supabaseEnv }),
], (req, { supabase, userClaims }) => createMcpHandler(() => buildServer(supabase, userClaims?.id ?? '')).fetch(req)));
