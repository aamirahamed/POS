# POS job worker

Runs on Aamir's Mac. It picks up Job Tracker work queued in the app (Create plan, Find people,
drafts when he presses Reach out, CV and cover letter requests and approved plans) and runs one
headless Claude Code session at a time in `~/portfolio`, using the `run-job-queue` and
`build-applications` skills there. Claude reports back through the `pos` MCP server, so the app
updates by itself. Nothing is ever sent or submitted: the skills only research and draft.

## Setup

1. Create `~/.config/pos-worker/env` (never in this repo), readable only by you:

   ```
   SUPABASE_URL=https://<project>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<service role key from Supabase > Project Settings > API>
   MCP_USER_ID=<your auth user id>
   ```

   `chmod 600 ~/.config/pos-worker/env`. Optional: `CLAUDE_BIN`, `PORTFOLIO_DIR`, `POLL_SECONDS`.

2. Try one pass by hand: `node worker/job-worker.mjs --once`.
3. Install it as a login agent: `worker/install.sh` (remove with `worker/install.sh --uninstall`).

## Day to day

- Pause: `touch ~/.config/pos-worker/paused`; resume: delete that file.
- Logs: `~/Library/Logs/pos-worker/worker.log`, plus one JSON file per Claude run.
- A run that ends without reporting back is retried once, then marked failed with its log path,
  so nothing loops.
- The Mac must be awake and logged in. Work queued while it sleeps starts when it wakes.
