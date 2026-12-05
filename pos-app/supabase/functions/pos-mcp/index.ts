// Supabase Edge Function: pos-mcp
// The hosted POS connector for Claude's mobile apps and Apple Watch (remote MCP over Streamable HTTP).
// Sign-in: Supabase Auth's OAuth 2.1 server. Claude discovers it from the 401 challenge, registers itself,
// and Aamir approves it once on the app's consent page (/oauth/consent). Every request then carries his
// token, and every query runs as him under row-level security; there is no service key in here.
// Tools: ./tools.ts. Placement rules: agent-rules/task-placement.md (synced to _shared/taskRules.ts).

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.4.0';
import { pipeline } from 'npm:@supabase/middleware@1.0.0';
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@1.10.0';
import { z } from 'npm:zod@4';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { TASK_PLACEMENT_RULES } from '../_shared/taskRules.ts';
import { addTask, listTasks, mapOutline, needsYou, project, search, updateTask } from './tools.ts';

const PROJECT_URL = 'https://iykdzhvlgraafoalzlbf.supabase.co';

// withSupabase looks for the newer publishable keys; projects that only have the classic anon key pass it
// in. Either way it's the public key: what limits access is the user's own token and row-level security.
const hasPublishableKey = !!(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY'));
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
const supabaseEnv = !hasPublishableKey && anonKey ? { env: { publishableKeys: { default: anonKey } } } : {};

const INSTRUCTIONS = `POS is Aamir's personal operating system. His to-dos are tasks in his Life Map: each task sits in a milestone, inside a project, inside a domain.
He often uses this by voice on his phone or Apple Watch: keep replies short and spoken-friendly, and don't read out IDs.
Today's list is the tasks he picked for today plus anything due today. Dates are Melbourne time.

${TASK_PLACEMENT_RULES}`;

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const run = async (fn: () => Promise<string>) => {
  try {
    return text(await fn());
  } catch (e) {
    return { ...text(e instanceof Error ? e.message : String(e)), isError: true };
  }
};

const buildServer = (db: SupabaseClient) => {
  const server = new McpServer({ name: 'pos', version: '1.0.0' }, { instructions: INSTRUCTIONS });
  const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  server.registerTool('list_tasks', {
    title: 'List tasks',
    description: "Lists to-dos. Views: today (picked for today or due today; the default), overdue, upcoming (due in the next `days` days), open (everything not done), recent (added in the last `days` days), done (finished in the last `days` days).",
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
      today: z.boolean().optional().describe("Put it on today's list."),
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

  return server;
};

Deno.serve(pipeline([
  withOAuthProtectedResource({
    resourceServer: `${PROJECT_URL}/functions/v1/pos-mcp`,
    authorizationServer: `${PROJECT_URL}/auth/v1`,
  }),
  withSupabase({ auth: 'user', ...supabaseEnv }),
], (req, { supabase }) => createMcpHandler(() => buildServer(supabase)).fetch(req)));
