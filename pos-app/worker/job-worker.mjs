#!/usr/bin/env node
// POS job worker: runs on Aamir's Mac (launchd agent com.aamir.pos-worker).
//
// Polls Supabase for Job Tracker work queued from the app, and runs one
// headless Claude Code session per item in the portfolio repo, where the
// build-applications and run-job-queue skills live:
//   - job_queue items (create_plan, find_people, draft_intro, ...) -> run-job-queue
//   - jobs with docs_status 'requested' or 'approved'               -> build-applications
//
// Claude reports back through the pos MCP server, so the app updates itself.
// Nothing is ever sent or submitted: the skills only research and draft.
//
// Settings come from ~/.config/pos-worker/env (never from the repo):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MCP_USER_ID
//   optional: CLAUDE_BIN, PORTFOLIO_DIR, POLL_SECONDS
// Pause it by creating ~/.config/pos-worker/paused.
//
// Run once by hand: node worker/job-worker.mjs --once

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, appendFileSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { makeNotifier } from './notify.mjs';

const HOME = homedir();
const CONFIG_DIR = join(HOME, '.config', 'pos-worker');
const LOG_DIR = join(HOME, 'Library', 'Logs', 'pos-worker');
// Claude's temporary files (text dumps, page PNGs for checks). Emptied before every run.
const SCRATCH = join(HOME, 'Library', 'Caches', 'pos-worker', 'scratch');
const ONCE = process.argv.includes('--once');
const TEST_NOTIFY = process.argv.includes('--test-notify');

// ---------- settings ----------

const readSettings = file => {
    const env = {};
    if (!existsSync(file)) return env;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
    return env;
};

const readEnv = () => {
    const file = join(CONFIG_DIR, 'env');
    if (!existsSync(file)) throw new Error(`Missing ${file}. See worker/README.md.`);
    const env = readSettings(file);
    for (const key of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'MCP_USER_ID']) {
        if (!env[key]) throw new Error(`${key} is not set in ${file}`);
    }
    return env;
};

const ENV = readEnv();
const USER_ID = ENV.MCP_USER_ID;
const PORTFOLIO = ENV.PORTFOLIO_DIR || join(HOME, 'portfolio');
const POLL_MS = Number(ENV.POLL_SECONDS || 30) * 1000;
const MAX_ATTEMPTS = 2;

const supabase = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

// The VS Code extension ships the CLI and changes its folder on every update,
// so pick the newest one unless CLAUDE_BIN says otherwise.
const claudeBin = () => {
    if (ENV.CLAUDE_BIN) return ENV.CLAUDE_BIN;
    const base = join(HOME, '.vscode', 'extensions');
    const versions = readdirSync(base)
        .filter(d => /^anthropic\.claude-code-\d/.test(d))
        .map(d => ({ d, v: d.match(/(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number) }))
        .sort((a, b) => a.v[0] - b.v[0] || a.v[1] - b.v[1] || a.v[2] - b.v[2]);
    for (const { d } of versions.reverse()) {
        const bin = join(base, d, 'resources', 'native-binary', 'claude');
        if (existsSync(bin)) return bin;
    }
    throw new Error('Claude Code CLI not found. Set CLAUDE_BIN in the env file.');
};

// ---------- logging ----------

mkdirSync(LOG_DIR, { recursive: true });
const log = msg => {
    const line = `${new Date().toISOString()} ${msg}\n`;
    process.stdout.write(line);
    appendFileSync(join(LOG_DIR, 'worker.log'), line);
};

const notify = makeNotifier(readSettings(join(CONFIG_DIR, 'notify')), log);

const jobLabel = job => (job ? `${job.role} at ${job.company}` : undefined);
const loadJob = async id => {
    if (!id) return null;
    const { data } = await supabase.from('jobs').select('id, company, role, fit_score, fit_verdict, docs_status, docs_plan').eq('id', id).maybeSingle();
    return data;
};

// ---------- what Claude may do ----------

const POS_TOOLS = [
    'get_job', 'list_jobs', 'upsert_jobs', 'list_job_queue', 'update_job_queue_item', 'upsert_contacts', 'list_contacts',
    'add_message_drafts', 'list_connections_at', 'upsert_target_companies', 'list_doc_requests', 'update_doc_request',
    'save_docs_plan', 'record_skill_gaps', 'list_skill_ledger',
].map(t => `mcp__pos__${t}`);

const ALLOWED_TOOLS = [
    ...POS_TOOLS,
    'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Skill', 'TodoWrite',
    'Bash(python3:*)', 'Bash(./build.sh:*)', 'Bash(node:*)', 'Bash(pdfinfo:*)', 'Bash(pdffonts:*)', 'Bash(pdftotext:*)',
    'Bash(pdftoppm:*)', 'Bash(cp:*)', 'Bash(ls:*)', 'Bash(mkdir:*)', 'Bash(cd:*)', 'Bash(cat:*)', 'Bash(grep:*)',
    'Bash(wc:*)', 'Bash(head:*)', 'Bash(tail:*)', 'Bash(echo:*)',
    'Bash(cv/render.sh:*)', 'Bash(./cv/render.sh:*)', 'Bash(cv/collect.sh:*)', 'Bash(./cv/collect.sh:*)',
];

const ADD_DIRS = [SCRATCH, join(HOME, 'career-ops-data'), join(HOME, 'POS'), join(HOME, '.claude', 'plugins', 'cache', 'career-ops')];

const RULES = 'This is an unattended run: nobody is reading the chat. Never ask a question or wait for an answer. '
    + 'Follow the skill\'s "Unattended mode" section. Never send, submit or post anything, never log into any site. '
    + 'If you are blocked, report it with the POS tool (status failed, with the reason) and stop. '
    + `Put every temporary file (text dumps, PNGs for checks, helper scripts) in ${SCRATCH}, never in the repo or /tmp; it is emptied for you. `
    + 'Bash runs only simple allowed commands: one command per call (a "cd <dir> && <command>" is fine), with literal paths: no shell variables, loops, heredocs or rm.';

const TIMEOUT_MIN = { create_plan: 45, evaluate: 30, find_people: 20, gambit_company: 25, draft_intro: 10, draft_followup: 10, docs: 40 };

// ---------- running Claude ----------

let currentChild = null;

const runClaude = (name, prompt, timeoutMin) => new Promise(resolve => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const logFile = join(LOG_DIR, `${stamp}-${name}.json`);
    const args = [
        '-p', prompt,
        '--output-format', 'json',
        '--permission-mode', 'dontAsk',
        '--allowedTools', ...ALLOWED_TOOLS,
        '--add-dir', ...ADD_DIRS,
    ];
    rmSync(SCRATCH, { recursive: true, force: true });
    mkdirSync(SCRATCH, { recursive: true });
    log(`start ${name} (log ${logFile})`);
    const child = spawn(claudeBin(), args, { cwd: PORTFOLIO, env: { ...process.env, PATH: `/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: SCRATCH, CAREER_OPS_DATA_DIR: join(HOME, 'career-ops-data') }, stdio: ['ignore', 'pipe', 'pipe'] });
    currentChild = child;
    let out = '';
    let err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    const timer = setTimeout(() => { log(`timeout ${name} after ${timeoutMin} min`); child.kill('SIGTERM'); }, timeoutMin * 60_000);
    child.on('error', e => log(`could not start claude: ${e.message}`));
    child.on('close', code => {
        currentChild = null;
        clearTimeout(timer);
        writeFileSync(logFile, out + (err ? `\n\n--- stderr ---\n${err}` : ''));
        let summary = '';
        try {
            const result = JSON.parse(out);
            summary = `${result.subtype ?? ''} turns=${result.num_turns ?? '?'} cost=$${(result.total_cost_usd ?? 0).toFixed(2)}`;
        } catch { summary = 'no JSON result'; }
        log(`end ${name} code=${code} ${summary}`);
        resolve({ code, logFile });
    });
});

// ---------- queue items ----------

// Drafts first (Aamir is waiting on them), then the rest oldest first.
const KIND_ORDER = ['draft_intro', 'draft_followup', 'find_people', 'gambit_company', 'evaluate', 'create_plan'];

const nextQueueItem = async () => {
    const { data, error } = await supabase.from('job_queue')
        .select('id, kind, status, attempts, job_id, company_id, contact_id, requested_at')
        .eq('user_id', USER_ID).eq('status', 'requested').order('requested_at', { ascending: true }).limit(50);
    if (error) throw error;
    const items = (data ?? []).sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    return items[0] ?? null;
};

const runQueueItem = async item => {
    const attempts = (item.attempts ?? 0) + 1;
    await supabase.from('job_queue').update({ attempts }).eq('id', item.id);
    const prompt = `${RULES}\n\nUse the run-job-queue skill. Process only job queue item ${item.id} (kind ${item.kind}). Leave every other queue item alone.`;
    const { logFile } = await runClaude(`${item.kind}-${item.id.slice(0, 8)}`, prompt, TIMEOUT_MIN[item.kind] ?? 20);

    const { data } = await supabase.from('job_queue').select('status, message').eq('id', item.id).maybeSingle();
    if (!data) return;
    if (['ready', 'failed', 'waiting_on_you'].includes(data.status)) { await notifyQueueItem(item, data); return; }
    // Claude stopped without reporting. Try once more, then give up so it can't loop.
    const done = attempts >= MAX_ATTEMPTS;
    const message = done ? `The worker ran this ${attempts} times without a result. Log: ${logFile}` : null;
    await supabase.from('job_queue').update({
        status: done ? 'failed' : 'requested',
        message,
        updated_at: new Date().toISOString(),
    }).eq('id', item.id);
    log(`${item.id} ${done ? 'marked failed' : 'requeued'}`);
    if (done) await notifyQueueItem(item, { status: 'failed', message });
};

const KIND_NAME = { create_plan: 'Create plan', evaluate: 'Evaluation', find_people: 'Find people', gambit_company: 'Outreach research', draft_intro: 'Drafting', draft_followup: 'Follow-up draft' };

const notifyQueueItem = async (item, result) => {
    const job = await loadJob(item.job_id);
    let company = job?.company;
    if (!company && item.company_id) {
        const { data } = await supabase.from('job_companies').select('name').eq('id', item.company_id).maybeSingle();
        company = data?.name;
    }
    const subject = jobLabel(job) ?? company;

    if (result.status === 'failed' || result.status === 'waiting_on_you') {
        await notify({
            title: result.status === 'failed' ? `${KIND_NAME[item.kind] ?? 'A run'} stopped` : 'Claude needs you',
            subject, detail: result.message, jobId: item.job_id, urgent: true, tag: 'warning',
        });
        return;
    }
    if (item.kind === 'create_plan') {
        const score = job?.fit_score != null ? ` Fit ${Number(job.fit_score).toFixed(1)}/5.` : '';
        if (job?.docs_status === 'waiting_on_you' && job.docs_plan) {
            await notify({ title: 'CV plan ready to approve', subject: `${subject}.${score}`, jobId: item.job_id, tab: 'application', urgent: true, tag: 'memo' });
        } else if (job?.docs_status === 'approved') {
            await notify({ title: 'CV plan auto-approved', subject: `${subject}.${score} Building the CV and cover letter now.`, jobId: item.job_id, tab: 'application', tag: 'memo' });
        } else {
            await notify({ title: 'Evaluation done', subject: `${subject}.${score} ${/FAIL|SKIP/i.test(job?.fit_verdict ?? '') ? 'Claude suggests skipping it.' : 'Open it to see the result.'}`, jobId: item.job_id, tag: 'bar_chart' });
        }
        return;
    }
    if (item.kind === 'draft_intro' || item.kind === 'draft_followup') {
        let who = '';
        if (item.contact_id) {
            const { data } = await supabase.from('job_contacts').select('name').eq('id', item.contact_id).maybeSingle();
            who = data?.name ? ` for ${data.name}` : '';
        }
        await notify({ title: `${item.kind === 'draft_followup' ? 'Follow-up' : 'Message'} draft ready${who}`, subject: company ? `${company}: copy it from their card and send it.` : 'Copy it from their card and send it.', jobId: item.job_id, tab: 'people', path: item.job_id ? undefined : '/jobs?tab=network', tag: 'speech_balloon' });
    }
};

// ---------- CV and cover letter requests ----------

// jobs has no attempts column, so count tries per request in memory
// (keyed by status + updated time, so a new request starts fresh).
const docsTries = new Map();

const nextDocsJob = async () => {
    const { data, error } = await supabase.from('jobs')
        .select('id, company, role, docs_status, docs_updated_at, docs_requested_at')
        .eq('user_id', USER_ID).in('docs_status', ['approved', 'requested'])
        .order('docs_requested_at', { ascending: true }).limit(20);
    if (error) throw error;
    // Approved plans first: Aamir has already said yes to them.
    const rows = (data ?? []).sort((a, b) => (a.docs_status === 'approved' ? 0 : 1) - (b.docs_status === 'approved' ? 0 : 1));
    return rows[0] ?? null;
};

const runDocsJob = async job => {
    const key = `${job.id}:${job.docs_status}:${job.docs_updated_at}`;
    const tries = (docsTries.get(key) ?? 0) + 1;
    docsTries.set(key, tries);
    const what = job.docs_status === 'approved'
        ? 'Aamir approved the saved plan (docs_plan): build the CV and cover letter from it now.'
        : 'Write the plan and save it with save_docs_plan for Aamir to approve in POS. If docs_note asks for changes to an earlier plan (docs_plan), revise that plan. If docs_review_first is false, build straight away instead.';
    const prompt = `${RULES}\n\nUse the build-applications skill. Process only job ${job.id} (${job.company}, ${job.role}). ${what}`;
    const { logFile } = await runClaude(`docs-${job.id.slice(0, 8)}`, prompt, TIMEOUT_MIN.docs);

    const { data } = await supabase.from('jobs').select('docs_status, docs_updated_at, docs_message, docs_plan').eq('id', job.id).maybeSingle();
    if (!data) return;
    const subject = jobLabel(job);
    if (data.docs_status !== job.docs_status || data.docs_updated_at !== job.docs_updated_at) {
        if (data.docs_status === 'waiting_on_you') {
            await notify({ title: data.docs_plan ? 'CV plan ready to approve' : 'Claude needs you', subject, jobId: job.id, tab: 'application', urgent: true, tag: 'memo' });
        } else if (data.docs_status === 'ready') {
            await notify({ title: 'CV and cover letter built', subject: `${subject}. Saved in POS too. Check them, then apply.`, jobId: job.id, tab: 'application', tag: 'white_check_mark' });
        } else if (data.docs_status === 'failed') {
            await notify({ title: 'CV build stopped', subject, detail: data.docs_message, jobId: job.id, tab: 'application', urgent: true, tag: 'warning' });
        }
        return;
    }
    if (tries >= MAX_ATTEMPTS) {
        const message = `The worker ran this ${tries} times without a result. Log: ${logFile}`;
        await supabase.from('jobs').update({
            docs_status: 'failed',
            docs_message: message,
            docs_updated_at: new Date().toISOString(),
        }).eq('id', job.id);
        log(`docs ${job.id} marked failed`);
        await notify({ title: 'CV build stopped', subject, detail: message, jobId: job.id, urgent: true, tag: 'warning' });
    }
};

// ---------- loop ----------

const tick = async () => {
    if (existsSync(join(CONFIG_DIR, 'paused'))) return false;
    // A plan already approved, or a draft, should not wait behind a long plan.
    const item = await nextQueueItem();
    if (item && (item.kind === 'draft_intro' || item.kind === 'draft_followup')) { await runQueueItem(item); return true; }
    const docs = await nextDocsJob();
    if (docs) { await runDocsJob(docs); return true; }
    if (item) { await runQueueItem(item); return true; }
    return false;
};

// Only one worker runs, so at start-up nothing can still be in progress. Anything
// marked so was cut off by a restart or a crash: put it back in the queue (the
// attempts guard still stops a run that keeps dying from looping).
const recoverOrphans = async () => {
    const { data: items } = await supabase.from('job_queue').select('id, kind, attempts')
        .eq('user_id', USER_ID).eq('status', 'in_progress');
    for (const item of items ?? []) {
        const done = (item.attempts ?? 0) >= MAX_ATTEMPTS;
        await supabase.from('job_queue').update({
            status: done ? 'failed' : 'requested',
            message: done ? 'The worker stopped during this run more than once. Press the button again to retry.' : null,
            updated_at: new Date().toISOString(),
        }).eq('id', item.id).eq('status', 'in_progress');
        log(`recovered ${item.kind} ${item.id} -> ${done ? 'failed' : 'requeued'}`);
    }
    const { data: jobs } = await supabase.from('jobs').select('id, docs_plan, docs_review_first')
        .eq('user_id', USER_ID).eq('docs_status', 'in_progress');
    for (const job of jobs ?? []) {
        // With a saved plan we can't tell a build from a revision, so hand the plan back
        // for approval (safe either way); without one, ask for the plan again.
        const status = job.docs_plan ? 'waiting_on_you' : 'requested';
        await supabase.from('jobs').update({
            docs_status: status,
            docs_message: job.docs_plan ? 'The worker was interrupted. Approve the plan again to build it, or ask for changes.' : null,
            docs_updated_at: new Date().toISOString(),
            docs_approved_at: null,
            docs_approved_by: null,
        }).eq('id', job.id).eq('docs_status', 'in_progress');
        log(`recovered docs ${job.id} -> ${status}`);
    }
};

// launchd sends SIGTERM on stop or reinstall: stop the Claude run with us, so it
// doesn't carry on unwatched. recoverOrphans() requeues its item on the next start.
for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
        log(`stopping (${signal})`);
        if (currentChild) currentChild.kill('SIGTERM');
        setTimeout(() => process.exit(0), 1500);
    });
}

const main = async () => {
    if (TEST_NOTIFY) {
        await notify({ title: 'Notifications are working', subject: 'POS will tell you here when it needs you.', tag: 'tada' });
        return;
    }
    log(`worker up (poll ${POLL_MS / 1000}s, claude ${claudeBin()})`);
    try { await recoverOrphans(); } catch (e) { log(`recovery error: ${e instanceof Error ? e.message : String(e)}`); }
    for (;;) {
        let worked = false;
        try {
            worked = await tick();
        } catch (e) {
            log(`error: ${e instanceof Error ? e.message : String(e)}`);
        }
        if (ONCE) break;
        if (!worked) await new Promise(r => setTimeout(r, POLL_MS));
    }
};

main();
