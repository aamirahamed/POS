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

const HOME = homedir();
const CONFIG_DIR = join(HOME, '.config', 'pos-worker');
const LOG_DIR = join(HOME, 'Library', 'Logs', 'pos-worker');
// Claude's temporary files (text dumps, page PNGs for checks). Emptied before every run.
const SCRATCH = join(HOME, 'Library', 'Caches', 'pos-worker', 'scratch');
const ONCE = process.argv.includes('--once');

// ---------- settings ----------

const readEnv = () => {
    const file = join(CONFIG_DIR, 'env');
    if (!existsSync(file)) throw new Error(`Missing ${file}. See worker/README.md.`);
    const env = {};
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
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
    'Bash(cv/render.sh:*)', 'Bash(./cv/render.sh:*)',
];

const ADD_DIRS = [SCRATCH, join(HOME, 'career-ops-data'), join(HOME, 'POS'), join(HOME, '.claude', 'plugins', 'cache', 'career-ops')];

const RULES = 'This is an unattended run: nobody is reading the chat. Never ask a question or wait for an answer. '
    + 'Follow the skill\'s "Unattended mode" section. Never send, submit or post anything, never log into any site. '
    + 'If you are blocked, report it with the POS tool (status failed, with the reason) and stop. '
    + `Put every temporary file (text dumps, PNGs for checks, helper scripts) in ${SCRATCH}, never in the repo or /tmp; it is emptied for you. `
    + 'Bash runs only simple allowed commands: one command per call (a "cd <dir> && <command>" is fine), with literal paths: no shell variables, loops, heredocs or rm.';

const TIMEOUT_MIN = { create_plan: 45, evaluate: 30, find_people: 20, gambit_company: 25, draft_intro: 10, draft_followup: 10, docs: 40 };

// ---------- running Claude ----------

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
    let out = '';
    let err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    const timer = setTimeout(() => { log(`timeout ${name} after ${timeoutMin} min`); child.kill('SIGTERM'); }, timeoutMin * 60_000);
    child.on('error', e => log(`could not start claude: ${e.message}`));
    child.on('close', code => {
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

    const { data } = await supabase.from('job_queue').select('status').eq('id', item.id).maybeSingle();
    if (!data || ['ready', 'failed', 'waiting_on_you'].includes(data.status)) return;
    // Claude stopped without reporting. Try once more, then give up so it can't loop.
    const done = attempts >= MAX_ATTEMPTS;
    await supabase.from('job_queue').update({
        status: done ? 'failed' : 'requested',
        message: done ? `The worker ran this ${attempts} times without a result. Log: ${logFile}` : null,
        updated_at: new Date().toISOString(),
    }).eq('id', item.id);
    log(`${item.id} ${done ? 'marked failed' : 'requeued'}`);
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

    const { data } = await supabase.from('jobs').select('docs_status, docs_updated_at').eq('id', job.id).maybeSingle();
    if (!data || data.docs_status !== job.docs_status || data.docs_updated_at !== job.docs_updated_at) return;
    if (tries >= MAX_ATTEMPTS) {
        await supabase.from('jobs').update({
            docs_status: 'failed',
            docs_message: `The worker ran this ${tries} times without a result. Log: ${logFile}`,
            docs_updated_at: new Date().toISOString(),
        }).eq('id', job.id);
        log(`docs ${job.id} marked failed`);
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

const main = async () => {
    log(`worker up (poll ${POLL_MS / 1000}s, claude ${claudeBin()})`);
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
