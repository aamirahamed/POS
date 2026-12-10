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

## Notifications

After each run the worker tells you when something needs you: a CV plan to approve, a CV and
cover letter built, a message draft ready, or a run that stopped.

- **Mac:** a banner. Install `terminal-notifier` (`brew install terminal-notifier`) so clicking it
  opens the job in POS; without it, the banner still shows via AppleScript.
- **Phone:** a push through the free ntfy app. Settings live in `~/.config/pos-worker/notify`:
  `NTFY_TOPIC` (a private random name; subscribe to it in the app), `APP_URL` (where a tap goes),
  optional `NTFY_SERVER` and `MAC_NOTIFY=0`. Pushes carry only the company, the role and what's
  needed, never CV content, messages or file paths.
- Test: `node worker/job-worker.mjs --test-notify`.

## Day to day

- Pause: `touch ~/.config/pos-worker/paused`; resume: delete that file.
- Logs: `~/Library/Logs/pos-worker/worker.log`, plus one JSON file per Claude run.
- A run that ends without reporting back is retried once, then marked failed with its log path,
  so nothing loops.
- Restarting or reinstalling the worker stops its current run; on start-up it puts any half-done
  item back in the queue (an interrupted CV build goes back to you for approval).
- The Mac must be awake and logged in. Work queued while it sleeps starts when it wakes.
