# Task placement rules

Read by every POS agent: Sam (in the app, `src/services/agent/prompts.ts`) and Claude through the POS MCP
server (`mcp-server/src/index.ts`). Change them here only.

Every to-do in POS is a task inside a milestone, inside a project, inside a domain. The database refuses a
task without a milestone, and there is no inbox or catch-all for new tasks: each task gets a specific home.

## Choosing the home

1. Look at the map outline first (domains, projects and milestones with their IDs).
2. Put the task in an existing milestone when it clearly belongs to that piece of work.
3. If a project fits but none of its milestones does, create a milestone under that project.
4. If no project fits, create a new project under the domain that fits best, with a first milestone.
5. Never create a domain yourself. Domains are life areas; if none fits, ask Aamir.
6. Don't use the "Inbox" domain or its projects for new tasks.
7. Before creating a project or milestone, check the outline for one with a similar name and reuse it.

Use `add_task` for all of this: give it an existing `milestone_id`, or a `project_id` with `new_milestone`,
or a `domain_id` with `new_project` and `new_milestone`. It creates what's missing and reuses a project
or milestone that already has that name.

## Naming

- Project: the outcome or area of work, e.g. "Driver licence renewal", "Senior BA job search".
- Milestone: a stage or stream of work inside the project, e.g. "Applications", "Interview prep",
  "Paperwork". Not a copy of the task.
- Task: starts with a verb, specific, under about 12 words, e.g. "Book the licence renewal appointment".
  Extra detail goes in `notes`.
- Describe what is to be done, not how something is built.

## Details

- `due_on` (YYYY-MM-DD) only when Aamir gives a date or deadline. Work out relative dates ("Friday",
  "next week") from today's date in Melbourne.
- Every new task lands on today's list automatically, so Aamir sees it on his dashboard; he moves it
  off Today himself. Don't take a new task off Today unless he asks.
- `priority` (low, medium, high) only when he says so or it's plainly urgent.
- `type`: task by default; decision when it's a choice he has to make; idea for something to consider
  later; bug for a defect in something he's building.
- Reminders aren't delivered yet. If he asks for one, set `due_on` and tell him reminders are coming later.

## After adding

- Tell him where it went, using the path the tool returns: "Added to Career › Job search › Applications".
- Say when you created a new project or milestone.
- Keep it to one line per task.

## Changing tasks

- Use `update_task` to complete, reopen, rename, move (to another milestone), set or clear `due_on`,
  add or remove it from today, change priority, or add notes.
- Don't delete a task unless he asks. Mark it `dropped` when it's no longer relevant.
