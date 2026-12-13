# Job Tracker: outreach, follow-ups and outcomes

Plan agreed with Aamir on 2026-12-10. POS and career-ops work together: POS holds the people, messages, reminders and outcomes; Claude Code (with career-ops modes) researches people and drafts the messages. Nothing is ever sent by Claude. Aamir sends every message himself.

Priority order: **A. Outreach** → **B. Follow-ups** → **C. Outcomes and insights**.

## Decisions (Aamir, 2026-12-10)

| Topic | Decision |
|---|---|
| Who to reach per job | Hiring manager, recruiter, a peer in the team, and mutual connections |
| How people get into POS | Claude researches public pages and adds them as **suggested**; Aamir confirms or rejects each in POS |
| No-ad outreach (career-ops `gambit`) | The Melbourne target list (`~/career-ops-data/melbourne-target-companies.md`), ranked by fit |
| How work starts | Buttons in POS queue work; it runs when Aamir tells Claude Code "run the job queue" (same model as Build CV + cover letter) |
| Follow-up rhythm after applying | Nudge at 7 days, again at 14, and at 21 days with no reply POS asks him to mark it **No reply** |
| Mutual connections | Aamir exports his LinkedIn connections (CSV); POS stores it privately and matches it to jobs and target companies. Refresh monthly |
| Volume | 20+ new outreach messages a week |
| Channels | Free LinkedIn: **connect without a note, then message once accepted**. **Email** where a recruiter's address is public (e.g. in the ad). No InMail, no Premium |
| Silent applications | New **No reply** status, separate from Rejected |
| Learning from outcomes | An **Insights** tab in the Job Tracker |
| Where drafts live | In POS, on each person: Copy, Open LinkedIn profile, Mark sent; edits are kept |

## Data model (new migration)

- **`job_companies`**: one row per employer, so jobs, people and connections meet in one place. `name`, `aliases`, `careers_url`, `target_rank` (from the Melbourne list), `target_status` (not_started, researching, outreach, paused), `notes`. `jobs` gets a nullable `company_id`.
- **`job_contacts`**: a person at a company, optionally tied to a job. `company_id`, `job_id` (nullable for no-ad outreach), `name`, `title`, `kind` (hiring_manager, recruiter, peer, mutual), `linkedin_url`, `email` (only when public), `source` (claude_research, linkedin_connection, manual), `evidence_url` (where Claude found them), `status` (suggested → confirmed → connect_sent → connected → messaged → replied, plus no_reply and dismissed), `next_action_on`, `notes`.
- **`contact_messages`**: `contact_id`, `channel` (linkedin_connect, linkedin_message, email), `purpose` (intro, follow_up_1, follow_up_2), `draft`, `final_text` (his edit), `status` (draft, sent), `sent_at`, `replied_at`.
- **`linkedin_connections`**: from LinkedIn's export: `first_name`, `last_name`, `linkedin_url`, `company`, `position`, `connected_on`. Private to Aamir (RLS), replaced on each import.
- **`job_queue`**: one generic queue for Claude work, replacing the need for a new queue per feature. `kind` (find_people, draft_intro, draft_followup, gambit_company), `job_id` / `company_id` / `contact_id`, `status` (requested, in_progress, waiting_on_you, ready, failed), `note`, `message`.
- **`jobs`**: add status `no_reply`; add `applied_at` (set when status first becomes applied; backfilled from `job_activities`); add `source_channel` (direct, agency, referral, outreach) for insights.
- Follow-up reminders reuse **`job_activities`** type `follow_up` (`activity_date` = due date, `is_completed`).

Claude's `supabase db push` is blocked, so Aamir applies the migration.

## A. Outreach (first)

**POS**
- **People card on each job page.** Suggested people show name, title, type, why Claude thinks it's them (evidence link) and Confirm / Dismiss. Confirmed people move through a simple flow:
  - LinkedIn: *Open profile* → *Mark connect sent* → (POS reminds him after 5 days to check) → *Mark connected* → the drafted message appears with *Copy* → *Mark sent* → *Mark replied*.
  - Email: the draft with *Copy* and a `mailto:` link → *Mark sent* → *Mark replied*.
- **Buttons:** *Find people* (queues find_people) and *Draft messages* (queues draft_intro for confirmed people).
- **Targets tab** in the Job Tracker: companies from the Melbourne list, ranked, with status and a *Start outreach* button (queues gambit_company). Shows any connections Aamir already has there.
- **Connections import:** upload LinkedIn's `Connections.csv`; POS matches connections to companies by name and alias and shows "You know 2 people here" on jobs and targets.
- **This week:** a counter of messages sent against the 20+ goal.

**POS MCP tools (local server and hosted connector where useful)**
- `list_job_queue`, `update_job_queue_item`
- `upsert_contacts` (adds as suggested), `list_contacts`
- `add_message_drafts`
- `list_connections_at` (company)
- `upsert_target_companies`

**Claude side:** a portfolio skill, `run-job-queue` ("run the job queue"):
- find_people: research public sources only (company site, the ad, news, public LinkedIn search results). Never guess an email. Add each person as suggested with an evidence link. Check `linkedin_connections` for mutuals.
- draft_intro / gambit_company: draft with career-ops `contacto` / `gambit`, applying `voice-dna.md` and the CV hard rules (no em dashes, the confidential list, work rights line allowed in recruiter messages). Connection requests carry **no note**; the message is drafted for after acceptance. Emails get a subject line and the `?utm_source=email` portfolio link. LinkedIn messages use `?utm_source=linkedin`.
- Report back through `update_job_queue_item`.

## A2. Autopilot (built 2026-12-10)

Goal: everything career-ops offers for a role from one click in POS, with no back and forth in Claude Code.

- **Create plan** (job page, sidebar): queues `create_plan`. The worker runs the career-ops evaluation (report saved and linked to the job), finds people, and saves a CV and cover letter plan (`jobs.docs_plan`). Jobs with no description ask for the ad to be pasted first.
- **Add a job** (Job Tracker header, replaces the old form): paste the link and the ad; company and role are guessed from them (editable); duplicates are caught by a cleaned-up link (LinkedIn and Seek job ids). Create plan adds the job and queues `create_plan`, then the dialog follows it in four steps: The role, Evaluation (score, verdict, strengths, gaps), CV plan (approve or request changes), People. Closing it doesn't stop anything. "Save without a plan" just adds the job.
- **Approve in POS:** the CV panel shows the plan with Approve and build (`docs_status` approved, the worker builds it) or Request changes (back to requested with the note; the worker revises the plan).
- **Reach out = draft:** confirming a person fires the `job_contacts_queue_draft` trigger, which queues a `draft_intro` for that person. The draft appears on their card a few minutes later.
- **Worker:** `pos-app/worker/job-worker.mjs`, a launchd agent on Aamir's Mac. Polls every 30 seconds, runs one headless `claude -p` at a time in `~/portfolio` (`--permission-mode dontAsk` with a fixed tool list: the pos job tools, file tools, web search and fetch, and a short Bash allowlist). Drafts first, then approved plans, then the rest. A run that ends without reporting back is retried once, then marked failed with its log path. Secrets live in `~/.config/pos-worker/env`, never in the repo. See `worker/README.md`.
- Migration `20261210010000_job_autopilot.sql`: queue kinds `create_plan` and `evaluate`, `job_queue.attempts`, `jobs.docs_plan`, docs status `approved`, the draft trigger.
- The skills `run-job-queue` and `build-applications` have an "Unattended mode" section the worker's prompt points to.

## A3. Networking and roles to review (built 2026-12-11)

- **Networking** (Job Tracker → Networking): every person in the search, with or without a job or company
  (`job_contacts.company_id` is now optional). Kinds: recruiter, hiring manager, referrer, in the team,
  you know them, other. Stages: to act on, waiting, replied, closed. Each row expands to the same contact
  card as a job page, plus notes and "Draft a follow-up". Add a person: optional company or agency
  (created if new), optional job, and "Draft a first message" (confirmed, which queues the draft).
- People can be added by career-ops (desktop `upsert_contacts`, with no job or company needed) and by
  any MCP client (hosted `add_contact`, `update_contact`, `list_contacts`). Claude-found people go in as
  suggested.
- **To review**: a new first job status. Roles Claude adds (hosted `add_job`, career-ops `upsert_jobs`)
  land there; Aamir qualifies them (to wishlist) or passes (archived) from the list row or the job page.
  Create plan needs a qualified role. Roles he adds himself (Add a job) go straight to wishlist.

## A4. Plan approval from MCP and documents stored in POS (built 2026-12-12)

Goal: Claude (Claude Duet, hosted connector) can take a qualified role from plan to a ready application without the Mac's chat or a manual approval. Nothing submits an application; Aamir presses Submit.

- **Plan status** (hosted `get_job`, `list_jobs`): `none`, `queued`, `awaiting_approval`, `approved`, `building`, `ready`, `failed`, derived from `docs_status` plus `docs_approved_at` (in_progress with an approval = building) and the latest `create_plan` queue item. `get_job` also gives the plan summary (its `## Angle` section), the error when failed, the auto-approve setting and the stored documents.
- **Approval:** one database function, `approve_docs_plan(job, by, note)`, used by the app's Approve button (`aamir-app`), the hosted `approve_plan` tool (`claude-mcp`) and auto-approve (`claude-mcp-auto`). It only moves a plan in `waiting_on_you` with a saved plan, so approving twice never builds twice; it stamps `docs_approved_at` / `docs_approved_by` and writes a job activity. A new or revised plan clears the approval.
- **Auto-approve:** `job_settings.auto_approve_claude_plans` (default off), a switch in the Job Tracker header. The hosted `update_job(create_plan)` stamps the queue item with `requested_by = claude-mcp` and `auto_approve` from the setting; the Mac connector's `save_docs_plan` approves straight away for that run. Plans started in the app always wait. Hosted `get_settings` reads it; there is no MCP setter.
- **Storage:** private bucket `job-docs` (PDF and plain text, 10 MB), files at `<user>/<job>/<kind>.<ext>`. The Mac connector's `update_doc_request(ready)` uploads the CV (`cv`), brochure (`cover_letter_pdf`) and letter text (`cover_letter_text`) with retries before marking ready, storing kind, filename, size, sha256, content type, storage key and upload time in `docs_files` beside the local path. A failed upload marks the request failed. Rebuilds overwrite the same keys.
- **Reading:** hosted `get_document(job, kind)` returns the details and a signed link that expires in 15 minutes (plus the text for `cover_letter_text`); `list_jobs(documents_ready)` lists ready roles. Users can only read their own folder (storage policy); only the Mac's service role writes. The app's ready card has a download button per stored file.

## B. Follow-ups (second)

- **Due dates computed in the database:** applied +7 → follow_up_1, +14 → follow_up_2, +21 → ask for No reply. For contacts: message sent +7 with no reply → one nudge, then close as no_reply at +14.
- **Nightly pg_cron job** (POS already runs pg_cron for Brain Gym) creates the `follow_up` activities and a task on the Today list under Career › Job search › Follow-ups, e.g. "Follow up with <company> on the PM application". This reaches his phone and Watch with no Claude run.
- Each due follow-up also queues draft_followup; the next "run the job queue" drafts it with career-ops `followup`, so the draft is waiting on the job or person.
- **Follow-ups due panel** at the top of the Job Tracker: who, why, the draft, Copy, Mark sent, Snooze 3 days.
- Marking a follow-up sent completes the Today task.
- Backfill on first run: the 15 current applications get their due dates from `applied_at`; anything already past 21 days goes straight to the No reply prompt.

## C. Outcomes and insights (third)

- **One-tap outcomes on each applied job:** Heard back, Interview, Rejected, No reply, Offer. Interview opens the existing `job_interviews` record.
- **Weekly check-in prompt** in the panel for anything applied 21+ days with no outcome.
- **Insights tab:** response rate and time to first response, split by role type (PM vs BA vs other), fit score band, source channel (direct, agency, referral, outreach), and whether outreach was sent. Computed in POS from its own tables, so no Claude run is needed.
- **career-ops sync:** when the queue runs, outcomes are written back to career-ops (`outcome` mode / `applications.md`) so `patterns` and `calibrate` learn which fit scores actually predict replies. A short monthly summary goes on the Insights tab.

## Guardrails

- Claude never sends messages, connection requests or emails, and never logs into LinkedIn.
- People data comes only from public pages or Aamir's own export; no email guessing or scraping behind logins.
- Contacts and connections are private to Aamir (RLS on every new table).
- Agency postings still need his per-posting OK before evaluation; outreach to agency recruiters named in an ad is fine.

## Build order

1. Migration (all tables above) → Aamir applies it.
2. A: MCP tools, People card, Targets tab, connections import, `run-job-queue` skill. Test on two live roles.
3. B: pg_cron job, Follow-ups panel, Today tasks, backfill.
4. C: outcome buttons, No reply status, Insights tab, career-ops sync.
