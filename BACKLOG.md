# POS Cleanup & Build Backlog

Created 2026-10-01. Order of work: P0 → P1 → P3 → P2 (P2 is parked for a later design discussion). Each item has an ID so we can refer to it, a size (S = under an hour, M = a session, L = several sessions), and a status.

Status: `[ ]` todo · `[~]` in progress · `[x]` done · `[?]` needs a decision from Aamir first

---

## P0 — Security and data safety

These come first because the live site exposes private data now, and because everything agent-driven depends on the Life Map not losing writes.

| ID | Item | Size | Status |
|---|---|---|---|
| S1 | **Lock down bank sync.** Done: `sync-redbark` now only runs for the `OWNER_USER_ID` secret (your user ID). Deployed 2026-10-01. | S | [x] |
| S2 | **Turn off public sign-up.** Done in code: the login screen no longer offers sign-up. **Your step:** Supabase → Authentication → Sign In / Providers → turn off "Allow new users to sign up". Google sign-in still creates accounts until you do. | S | [~] |
| S3 | **Remove the daily summary email function.** Done: code removed and the live function deleted 2026-10-01. **Your step:** check Supabase → Integrations → Cron for a job that called it, and delete it. | S | [~] |
| S4 | **Stop exposing the Gemini key.** Done 2026-10-03: Sam and the Mentor now call Gemini through the `gemini-proxy` edge function (owner-only, text generation only); the key is a Supabase secret and no longer in the website build. **Your steps:** (1) delete `VITE_GEMINI_API_KEY` from Vercel's environment variables; (2) when convenient, create a fresh key, run `supabase secrets set GEMINI_API_KEY=...`, update `supabase/functions/.env`, and delete the old key, because old Vercel deployments still contain it. | S | [~] |
| S5 | **Make `MENTOR.md` private.** Done: the memo now lives in `user_facts` (key `strategy_memo`), the public file is deleted, and the Finance prompt no longer contains your account details. Goes live on the next deploy. | S | [x] |
| S6 | **Stop the web app overwriting Claude's changes.** Done 2026-12-04: the map is one row per node (`lifemap_nodes`) and per task (`lifemap_tasks`); the app saves only changed rows and refreshes live; the MCP server writes rows. The database enforces the hierarchy, and every task has a milestone. Left: rename the legacy inbox IDs (R6). | L | [x] |
| S7 | **Capture the full database schema in the repo.** Done: `supabase/migrations/20261001000000_baseline.sql` (25 tables, 52 access rules) replaces the 7 partial migrations, tested on an empty database, and Supabase's migration history now matches. All 52 rules limit rows to their owner. | S | [x] |
| S8 | **Delete the `inspect-db` debug function.** It's deployed but not in the repo, and returns every user's full Life Map with no check on who's asking. Source saved. **Your step:** Claude Code's permission check blocked me, so delete it in Supabase → Edge Functions. | S | [~] |
| S9 | **Make the GitHub repo private.** `aamirahamed/POS` is public: your strategy memo, full profile, and finance rules (rent amounts) are readable, including in git history. No keys were ever committed. **Your step:** GitHub → Settings → Danger Zone → Change visibility. | S | [?] |

## P1 — Remove stale features

This is cheap, low-risk, and shrinks the code before the bigger redesigns. Code is removed only; database tables stay until R9.

| ID | Item | Size | Status |
|---|---|---|---|
| R1 | **Remove Assignment Tracker.** Done: module, route, nav item, and the `SemesterTracker` link removed (that folder is a clean copy of its own GitHub repo, now gitignored). | S | [x] |
| R2 | **Remove Thought Incubator.** Done: page, store, route, nav. | S | [x] |
| R3 | **Remove Quick Capture.** Done: page, route, nav. | S | [x] |
| R4 | **Remove Briefs page.** Done: page, route, nav. Briefs are still reachable from the Brief buttons on domains and projects; the MCP brief tools are unchanged. Better placement comes in A5. | S | [x] |
| R5 | **Remove dead code.** Done: `geminiService.ts`, 8 unused components, the local-only inbox list and Sam's `add_inbox_item` tool. Lint errors 188 → 174. Possible follow-up: some helper functions in `financeUtils.ts` and the CSV import path in `useFinanceStore.ts` were only used by the removed components. | S | [x] |
| R6 | **Remove the legacy pillar/thread/initiative/subnode migration code.** Moved into S6. The stored map has no legacy types or statuses, but three inbox nodes still use legacy IDs, so the code can only go once S6 renames them. | S | [ ] |
| R7 | **Clean the root folder.** Done: stale docs moved to `docs/archive`, specs to `docs/specs`, your profile to the gitignored `private/` folder; `CLAUDE.md` added; `.gitignore` fixed and `supabase/.temp` untracked. Duplicate `pos-app/pos_detailed_features.md` deleted. | S | [x] |
| R8 | **Decided: keep** Job Tracker + extension, Shopping, Wishlist, Finance, Mentor page, YD roster/earnings for now. | — | [x] |
| R9 | Export and then drop the `subjects` table (the only Assignment Tracker table that exists; `assignments` and `semesters` were never created in the live database). Only after you confirm. | S | [?] |

## P3 — Product features

| ID | Item | Size | Status |
|---|---|---|---|
| D1 | **One to-do model.** Decided 2026-12-04: the to-do is the Life Map task. Every task has a project and milestone (agents create them when none fits; no catch-all). Phase 1 done (S6, with priority, due date, Today and reminder fields on tasks). Phase 2 done: `lifemap_add_task` and `lifemap_task_list` in the database, shared placement rules (`agent-rules/task-placement.md`), the same add/update/list tools for Sam and the MCP server; Sam's "remind me" now makes a task with a due date. Phase 3 done: the dashboard Today section with Plan your day, and the Tasks page, replacing Today's Focus and Reminders. Left: move the old open reminders into tasks, triage the stale tasks, fold the Mentor page's browser-only reminders in. Reminder delivery parked. Today widget rebuilt 2026-12-09: list beside the selected task, drag to order (`today_order`), notes, Lock In on a task, undo. Hosted connector for Claude's phone and Apple Watch apps done and working (`pos-mcp` as "POS Mobile", OAuth sign-in through Supabase, consent page in the app; connected 2026-12-05). | M | [~] |
| D2 | **Dashboard redesign: action-oriented.** Lead with what to do today: to-dos, what's waiting on you, decisions pending, and today's calendar. Move the clock, stats and roster detail lower or onto their own pages. | M | [ ] |
| D3 | **Brain Gym.** Spec: [docs/specs/BRAIN_GYM.md](docs/specs/BRAIN_GYM.md). Phase 1 (routine, visuals, helper) and phase 2 (News Curator, Session Builder, series, verified Numbers, Grader, nightly schedule, interview level pinned to APM–PM) shipped. Phase 3: story bank, market analysis and the two tracks (Senior BA primary, PM) built (awaiting your test); next the story bank's BA lens and positioning reps, then spoken answers and the mock interviewer. | L | [~] |
| D4 | **Fix the extension's account sync** (broken since 5 May). | S | [ ] |
| D5 | **Job outreach, follow-ups and outcomes.** Spec: [docs/specs/JOB_OUTREACH.md](docs/specs/JOB_OUTREACH.md). Phase A (outreach) built 2026-12-10, awaiting your test: migration `20261210000000_job_outreach.sql` (companies, people, messages, LinkedIn connections, a Claude queue, `no_reply` status, `applied_at`), People panel on each job, Targets tab with connections import and the weekly counter, MCP tools, and the portfolio skill `run-job-queue`. Autopilot built 2026-12-10 (Create plan, plan approval in POS, drafts on Reach out, Mac worker; migration `20261210010000_job_autopilot.sql`), awaiting setup and test. Next: B (follow-up reminders via pg_cron, Today tasks, Follow-ups panel), then C (one-tap outcomes, Insights tab, career-ops sync). | L | [~] |

## P2 — Make POS agent-driven (PARKED)

Parked until after P3. A1 and A2 need a design conversation before any code is written.

| ID | Item | Size | Status |
|---|---|---|---|
| A1 | **Personal context layer ("what POS knows about me").** Replace the three overlapping stores (`MENTOR.md`, `mentor_profile_memory`, `user_facts`) with one structured store: goals, key decisions (with the reasoning and date), memories, preferences and constraints. Each entry records where it came from. Both agents read it on every turn and write to it when you tell them something new. | L | [?] |
| A2 | **One agent, one tool layer.** Today there are two separate AIs: Sam (Gemini, running in the browser) and Claude (through the MCP server). Move to one server-side agent backend with a shared set of tools that both the in-app chat and the MCP server use. This also removes the LLM key from the browser. | L | [?] |
| A3 | **One shared way to change data.** The app, the agent and the MCP server should all go through the same functions, so every change is validated and logged to the activity feed. Right now your own edits in the app are never logged. | M | [ ] |
| A4 | **Finish the Life Map model.** Use the existing (tested) status/progress calculation in the screens; convert old statuses (`backlog`, `active`, `completed`); stop counting dropped tasks in progress bars; rank "Needs You" properly; make `create_subtree` all-or-nothing; show relations in the app. | M | [ ] |
| A5 | **Make briefs contextual.** Show the brief inside the project (focus mode and a project panel). The agent keeps it current as the project moves. Save when you leave a field, not on every keystroke. | M | [ ] |
| A6 | **Agent-first capture.** Anything you tell the agent ("idea for X", "remind me", "decided to Y") lands in the right place: an idea on the relevant project, a to-do, a decision log entry, or a reminder. This replaces the removed Incubator and Quick Capture. | M | [ ] |

## P4 — Ongoing hygiene

| ID | Item | Size | Status |
|---|---|---|---|
| H1 | Add tests for the agent tools and the data-change layer (A3). | M | [ ] |
| H2 | Run lint and tests before every deploy. | S | [ ] |
| H3 | **Update Sam's model names.** Sam, the Mentor and the Finance agent ask for `gemini-2.5-*` models; `gemini-2.5-pro` is no longer available on this key, so Finance silently falls back to Flash. Pin current versions (the helper uses `gemini-3.8-flash` and `gemini-3.1-pro-preview`). | S | [ ] |
