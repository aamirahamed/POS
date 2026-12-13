import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListPromptsRequestSchema,
  ListToolsRequestSchema,
  GetPromptRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { 
  fetchLifeMap, 
  createProject, 
  createMilestone, 
  createDomain,
  updateNode,
  deleteNode,
  getProject,
  searchMap,
  getActivity,
  getNeedsYou,
  createSubtree,
  applyTemplate,
  addRelation,
  removeRelation
} from './lifemapService.js';
import { addTask, deleteTaskById, getMapOutline, listTasks, readTaskRules, TaskView, updateTaskById } from './tasksService.js';
import {
  createProjectBrief,
  updateProjectBrief,
  appendToBriefList,
  resolveBriefSuggestion,
  getProjectBrief,
  searchBriefs,
  getBriefHistory,
  listProjectBriefs,
  renderBrief
} from './briefService.js';
import { upsertJobs, listJobs, getJob, listDocRequests, updateDocRequest, markJobsUnavailable, saveDocsPlan } from './jobsService.js';
import { listJobQueue, updateJobQueueItem, upsertContacts, listContacts, addMessageDrafts, upsertTargetCompanies, listConnectionsAt } from './outreachService.js';
import { recordSkillGaps, listSkillLedger, updateSkill, mergeSkills } from './skillsService.js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// quiet: dotenv 17 otherwise prints a banner to stdout, which corrupts the MCP stream
dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

const server = new Server(
  {
    name: "pos-mcp-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
      prompts: {}
    }
  }
);

// ──────────────────────────────────────────────────────────
// Prompts
// ──────────────────────────────────────────────────────────

server.setRequestHandler(ListPromptsRequestSchema, async () => {
  return {
    prompts: [
      {
        name: "pos_lifemap_rules",
        description: "The rules for modifying Aamir's Life Map. Read this before calling any POS tools.",
      }
    ]
  };
});

server.setRequestHandler(GetPromptRequestSchema, async (request) => {
  if (request.params.name !== "pos_lifemap_rules") {
    throw new Error("Unknown prompt");
  }

  return {
    description: "Life Map Rules",
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: `You are connected to Aamir's Personal Operating System (POS). You have full create, read, update and delete access to his Life Map.

MAP RULES:
1. The hierarchy is strictly Domain -> Project -> Milestone -> Task. The database refuses anything else.
2. Use update_node to rename items or change their status, and delete_node only when asked (it deletes everything under the node).
3. Never create a domain without asking Aamir.

${readTaskRules()}`
        }
      }
    ]
  };
});

// ──────────────────────────────────────────────────────────
// Tools
// ──────────────────────────────────────────────────────────

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "get_lifemap_state",
        description: "Gets a simplified tree structure of the current Domains, Projects, and Milestones in the POS Life Map.",
        inputSchema: {
          type: "object",
          properties: {},
          required: []
        }
      },
      {
        name: "create_project",
        description: "Creates a new Project under a specific Domain.",
        inputSchema: {
          type: "object",
          properties: {
            parent_id: { type: "string", description: "The exact node ID of the parent Domain." },
            label: { type: "string", description: "The name of the new project." }
          },
          required: ["parent_id", "label"]
        }
      },
      {
        name: "create_milestone",
        description: "Creates a new Milestone under a specific Project.",
        inputSchema: {
          type: "object",
          properties: {
            parent_id: { type: "string", description: "The exact node ID of the parent Project." },
            label: { type: "string", description: "The name of the new milestone." }
          },
          required: ["parent_id", "label"]
        }
      },
      {
        name: "get_map_outline",
        description: "Lists every domain, project and milestone with their IDs and open task counts. Use it to choose where a task goes before add_task.",
        inputSchema: { type: "object", properties: {} }
      },
      {
        name: "add_task",
        description: "Adds a to-do to the Life Map. Every task lives in a milestone inside a project inside a domain. Give an existing milestone_id; or a project_id plus new_milestone; or a domain_id plus new_project and new_milestone. Missing homes are created, and an existing project or milestone with the same name is reused. Returns the path, e.g. \"Career › Job search › Applications\": tell Aamir where it went. Read the pos_lifemap_rules prompt for how to choose and name homes.",
        inputSchema: {
          type: "object",
          properties: {
            text: { type: "string", description: "The task: starts with a verb, specific, under about 12 words." },
            milestone_id: { type: "string", description: "An existing milestone to put the task in." },
            project_id: { type: "string", description: "An existing project; use with new_milestone." },
            domain_id: { type: "string", description: "An existing domain; use with new_project and new_milestone." },
            new_project: { type: "string", description: "Name of the project to create (or reuse) under domain_id." },
            new_milestone: { type: "string", description: "Name of the milestone to create (or reuse) under the project." },
            due_on: { type: "string", description: "Due date YYYY-MM-DD, only when Aamir gives one." },
            priority: { type: "string", enum: ["low", "medium", "high"] },
            notes: { type: "string", description: "Extra detail that doesn't belong in the task text." },
            type: { type: "string", enum: ["task", "decision", "idea", "bug"] },
            owner: { type: "string", enum: ["me", "claude"], description: "Who does it; default me." },
            external_key: { type: "string", description: "Idempotency key: the same key never creates a second task." }
          },
          required: ["text"]
        }
      },
      {
        name: "list_tasks",
        description: "Lists to-dos with their full path. Views: today (picked for today, due today or overdue), overdue, upcoming (due in the next `days` days), open (all not done), recent (added in the last `days` days), done (completed in the last `days` days).",
        inputSchema: {
          type: "object",
          properties: {
            view: { type: "string", enum: ["today", "overdue", "upcoming", "open", "recent", "done"] },
            domain_id: { type: "string" },
            project_id: { type: "string" },
            milestone_id: { type: "string" },
            query: { type: "string", description: "Only tasks whose text contains this." },
            days: { type: "number", description: "Window for upcoming, recent and done (default 7)." },
            limit: { type: "number" }
          }
        }
      },
      {
        name: "create_domain",
        description: "Creates a new top-level Domain.",
        inputSchema: {
          type: "object",
          properties: {
            label: { type: "string", description: "The name of the new domain." }
          },
          required: ["label"]
        }
      },
      {
        name: "update_node",
        description: "Updates the label or status of an existing Domain, Project, or Milestone.",
        inputSchema: {
          type: "object",
          properties: {
            node_id: { type: "string" },
            label: { type: "string", description: "Optional new name for the node." },
            status: { type: "string", description: "Optional new status (e.g. active, completed, backlog)." },
            manual_status_override: { type: "boolean", description: "Optional boolean to manually override computed status." },
            kind: { type: "string", description: "Optional project kind string." },
            repo_url: { type: "string", description: "Optional repo URL string." }
          },
          required: ["node_id"]
        }
      },
      {
        name: "update_task",
        description: "Changes a to-do: complete or reopen it, rename it, move it to another milestone, set or clear its due date, put it on or take it off today's list, change priority, type or owner, or add notes. Mark irrelevant tasks dropped rather than deleting them.",
        inputSchema: {
          type: "object",
          properties: {
            task_id: { type: "string" },
            node_id: { type: "string", description: "Optional: the milestone the task is in (older callers)." },
            text: { type: "string" },
            completed: { type: "boolean", description: "Shortcut: true = done, false = not_started." },
            status: { type: "string", enum: ["not_started", "in_progress", "blocked", "parked", "done", "dropped"] },
            priority: { type: ["string", "null"], enum: ["low", "medium", "high", null] },
            due_on: { type: ["string", "null"], description: "YYYY-MM-DD, or null to clear." },
            today: { type: "boolean", description: "true puts it on today's list; false takes it off." },
            notes: { type: ["string", "null"] },
            type: { type: "string", enum: ["task", "decision", "idea", "bug"] },
            owner: { type: "string", enum: ["me", "claude"] },
            position: { type: "number" },
            move_to_milestone_id: { type: "string", description: "Move the task to this milestone." }
          },
          required: ["task_id"]
        }
      },
      {
        name: "delete_node",
        description: "Recursively deletes a node and all of its children.",
        inputSchema: {
          type: "object",
          properties: {
            node_id: { type: "string" }
          },
          required: ["node_id"]
        }
      },
      {
        name: "delete_task",
        description: "Deletes a task. Only when Aamir asks; otherwise mark it dropped with update_task.",
        inputSchema: {
          type: "object",
          properties: {
            task_id: { type: "string" },
            node_id: { type: "string", description: "Optional: the milestone the task is in." }
          },
          required: ["task_id"]
        }
      },
      {
        name: "get_project",
        description: "Fetches a single project and its full depth (milestones and tasks).",
        inputSchema: {
          type: "object",
          properties: {
            project_id: { type: "string" }
          },
          required: ["project_id"]
        }
      },
      {
        name: "get_activity",
        description: "Fetches recent activity logs.",
        inputSchema: {
          type: "object",
          properties: {
            limit: { type: "number", description: "Optional limit. Default 50." },
            project_id: { type: "string", description: "Optional filter by project." },
            actor: { type: "string", description: "Optional filter by actor." }
          }
        }
      },
      {
        name: "search_map",
        description: "Searches nodes and tasks by text.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
            project_id: { type: "string" }
          },
          required: ["query"]
        }
      },
      {
        name: "get_needs_you",
        description: "Returns tasks that are blocked, need decisions, or are owned by 'me'.",
        inputSchema: {
          type: "object",
          properties: {}
        }
      },
      {
        name: "create_subtree",
        description: "Creates multiple nested nodes in one operation.",
        inputSchema: {
          type: "object",
          properties: {
            parent_id: { type: "string" },
            nodes: { 
              type: "array", 
              items: { type: "object" },
              description: "Array of objects with { label, type, tasks: [{text, type, ...}] }"
            }
          },
          required: ["parent_id", "nodes"]
        }
      },
      {
        name: "apply_template",
        description: "Creates a pre-defined tree template.",
        inputSchema: {
          type: "object",
          properties: {
            template_name: { type: "string" },
            label: { type: "string" },
            parent_id: { type: "string" }
          },
          required: ["template_name", "label", "parent_id"]
        }
      },
      {
        name: "add_relation",
        description: "Adds a dependency relation between two nodes or tasks.",
        inputSchema: {
          type: "object",
          properties: {
            source_id: { type: "string", description: "The ID of the node/task that depends on or blocks." },
            target_id: { type: "string", description: "The ID of the target node/task." },
            relation_type: { type: "string", description: "Must be: blocks, depends_on, related_to, duplicate_of" }
          },
          required: ["source_id", "target_id", "relation_type"]
        }
      },
      {
        name: "remove_relation",
        description: "Removes a dependency relation between two nodes or tasks.",
        inputSchema: {
          type: "object",
          properties: {
            source_id: { type: "string" },
            target_id: { type: "string" },
            relation_type: { type: "string", description: "Optional filter by relation type." }
          },
          required: ["source_id", "target_id"]
        }
      },
      {
        name: "create_project_brief",
        description: "Creates a Project Brief for a Domain or Project. The depth rule: recruiter-readable, engineer-respectable.",
        inputSchema: {
          type: "object",
          properties: {
            node_id: { type: "string" },
            fields: { type: "object", description: "Initial fields to set." }
          },
          required: ["node_id", "fields"]
        }
      },
      {
        name: "update_project_brief",
        description: "Partially updates a Project Brief. Resolves stickiness rules. The depth rule: recruiter-readable, engineer-respectable.",
        inputSchema: {
          type: "object",
          properties: {
            node_id: { type: "string" },
            fields: { type: "object" },
            reason: { type: "string" }
          },
          required: ["node_id", "fields"]
        }
      },
      {
        name: "append_to_brief_list",
        description: "Appends an item to a list field in a brief (e.g. features, outcomes). The depth rule: recruiter-readable, engineer-respectable.",
        inputSchema: {
          type: "object",
          properties: {
            node_id: { type: "string" },
            list_name: { type: "string" },
            item: { type: "object" },
            external_key: { type: "string" }
          },
          required: ["node_id", "list_name", "item"]
        }
      },
      {
        name: "resolve_brief_suggestion",
        description: "Accepts or rejects a pending brief suggestion.",
        inputSchema: {
          type: "object",
          properties: {
            suggestion_id: { type: "string" },
            accept: { type: "boolean" }
          },
          required: ["suggestion_id", "accept"]
        }
      },
      {
        name: "get_project_brief",
        description: "Fetches a project brief. The depth rule: recruiter-readable, engineer-respectable.",
        inputSchema: {
          type: "object",
          properties: {
            node_id: { type: "string" },
            sections: { type: "array", items: { type: "string" } }
          },
          required: ["node_id"]
        }
      },
      {
        name: "list_project_briefs",
        description: "Lists all project briefs.",
        inputSchema: {
          type: "object",
          properties: {}
        }
      },
      {
        name: "search_briefs",
        description: "Searches project briefs by text.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" }
          },
          required: ["query"]
        }
      },
      {
        name: "get_brief_history",
        description: "Fetches revision history for a brief.",
        inputSchema: {
          type: "object",
          properties: {
            node_id: { type: "string" },
            field: { type: "string" }
          },
          required: ["node_id"]
        }
      },
      {
        name: "render_brief",
        description: "Deterministically renders a brief variant (portfolio, cv_entry, elevator, agent_context).",
        inputSchema: {
          type: "object",
          properties: {
            node_id: { type: "string" },
            variant: { type: "string", description: "portfolio, cv_entry, elevator, or agent_context" }
          },
          required: ["node_id", "variant"]
        }
      },
      {
        name: "upsert_jobs",
        description: "Adds or updates Job Tracker roles from career-ops, matched by posting URL. New roles go in as 'to_review' (Aamir qualifies them to 'wishlist' before any plan is built) with source 'career-ops'. Updates only change fit fields (score, verdict, archetype, notes, CV pick, report path, posted date) and fill empty basics; status, priority and notes are owned by POS and never changed.",
        inputSchema: {
          type: "object",
          properties: {
            jobs: {
              type: "array",
              description: "Up to 200 roles.",
              items: {
                type: "object",
                properties: {
                  url: { type: "string" },
                  company: { type: "string" },
                  role: { type: "string" },
                  location: { type: "string" },
                  work_mode: { type: "string", description: "remote, hybrid, onsite or unknown" },
                  employment_type: { type: "string", description: "full-time, part-time, contract, intern or unknown" },
                  salary_range: { type: "string" },
                  description: { type: "string" },
                  fit_score: { type: "number", description: "0 to 5, one decimal" },
                  fit_verdict: { type: "string", description: "PASS, MARGINAL, FAIL or SKIP" },
                  archetype: { type: "string" },
                  fit_notes: { type: "string", description: "Why it fits, red flags, things to confirm" },
                  cv_pick: { type: "string" },
                  report_path: { type: "string" },
                  posted_at: { type: "string", description: "YYYY-MM-DD" }
                },
                required: ["url", "company", "role"]
              }
            }
          },
          required: ["jobs"]
        }
      },
      {
        name: "list_jobs",
        description: "Lists Job Tracker roles with their POS status (the source of truth for status) and when it last changed. Optional filters: status, source (e.g. 'career-ops').",
        inputSchema: {
          type: "object",
          properties: {
            status: { type: "string", description: "to_review (found by Claude, waiting for Aamir to qualify), wishlist (qualified, not applied), applied, interviewing, offer, rejected, no_reply, archived or unavailable" },
            source: { type: "string" },
            limit: { type: "number", description: "Default 200, max 500" }
          }
        }
      },
      {
        name: "save_docs_plan",
        description: "Saves the CV and cover letter plan (markdown) on a job for Aamir to approve in POS, and sets the document request to waiting_on_you (opening one if needed). When he approves, the job shows up in list_doc_requests with docs_status 'approved' and the build can start; if he asks for changes it comes back as 'requested' with his note in docs_note. Exception: when the plan comes from a Create plan run that Claude queued through the hosted connector with auto-approve on, it is approved straight away (returns auto_approved: true, docs_status approved) and the worker builds it next. No em dashes.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "Job id" },
            plan: { type: "string", description: "The plan in markdown: angle, base CV, bullet changes drafted in full, page 1 summary, the four 'Why I'm suited' lines and the four rows, gaps, exclusions" },
            message: { type: "string", description: "One line shown in POS" }
          },
          required: ["id", "plan"]
        }
      },
      {
        name: "list_job_queue",
        description: "Lists work Aamir queued from the Job Tracker, oldest first: create_plan (evaluation + people + CV plan for a job), evaluate, find_people (research who to contact for a job), draft_intro (draft first messages to confirmed people), draft_followup, and gambit_company (outreach to a target company with no open role). Includes the job or company. Set include_active to also return items in progress or waiting on him.",
        inputSchema: { type: "object", properties: { include_active: { type: "boolean" } } }
      },
      {
        name: "update_job_queue_item",
        description: "Reports progress on a queued outreach item so POS shows it: in_progress, waiting_on_you (a question for Aamir in Claude Code), ready (done; say what was added) or failed. message is one or two sentences shown in POS.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string" },
            status: { type: "string", description: "in_progress, waiting_on_you, ready or failed" },
            message: { type: "string" }
          },
          required: ["id", "status"]
        }
      },
      {
        name: "upsert_contacts",
        description: "Adds people to Aamir's network: about a job (job_id), at a company (company), or neither (a recruiter or potential referrer to keep in touch with). New people go in as 'suggested' for Aamir to confirm in POS; existing people (matched by LinkedIn URL, or name at the company) only get missing details filled, and their status is never changed. Use public sources only, give evidence_url for each, and never guess an email address.",
        inputSchema: {
          type: "object",
          properties: {
            contacts: {
              type: "array",
              description: "Up to 50 people.",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  job_id: { type: "string", description: "The job this person is for, if any; the company is taken from it" },
                  company: { type: "string", description: "Their company or recruitment agency, if known" },
                  title: { type: "string" },
                  kind: { type: "string", description: "recruiter, hiring_manager, referrer (could refer him), peer, mutual (someone Aamir already knows) or other" },
                  linkedin_url: { type: "string" },
                  email: { type: "string", description: "Only if published, e.g. in the ad" },
                  source: { type: "string", description: "claude_research (default), linkedin_connection or manual" },
                  evidence_url: { type: "string", description: "The page that shows this person holds this role" },
                  why: { type: "string", description: "One line: why this person, e.g. 'Head of Product, the role reports to them'" }
                },
                required: ["name"]
              }
            }
          },
          required: ["contacts"]
        }
      },
      {
        name: "list_contacts",
        description: "Lists people in Aamir's network with their status (suggested, confirmed, connect_sent, connected, messaged, replied, no_reply, dismissed), linked job and message drafts. Filter by contact_id, job_id, company, kind and/or status (comma-separated); no_job: true lists only people not tied to a job. No filter lists everyone.",
        inputSchema: {
          type: "object",
          properties: {
            contact_id: { type: "string" },
            job_id: { type: "string" },
            company: { type: "string" },
            kind: { type: "string", description: "recruiter, hiring_manager, referrer, peer, mutual, other (comma-separated)" },
            status: { type: "string" },
            no_job: { type: "boolean" }
          }
        }
      },
      {
        name: "add_message_drafts",
        description: "Saves drafted messages on people for Aamir to copy and send himself. LinkedIn connection requests go without a note, so a linkedin_message is the message sent after the request is accepted. Use email only when the person's address is public. An unsent draft for the same purpose and channel is replaced; a sent message is never touched. Drafts must not contain em dashes.",
        inputSchema: {
          type: "object",
          properties: {
            drafts: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  contact_id: { type: "string" },
                  channel: { type: "string", description: "linkedin_message or email" },
                  purpose: { type: "string", description: "intro, follow_up_1 or follow_up_2" },
                  subject: { type: "string", description: "Emails only" },
                  draft: { type: "string" }
                },
                required: ["contact_id", "draft"]
              }
            }
          },
          required: ["drafts"]
        }
      },
      {
        name: "upsert_target_companies",
        description: "Adds or updates companies on Aamir's target list for outreach without an open role (the Targets tab). Matched by normalised name; only the fields given are changed.",
        inputSchema: {
          type: "object",
          properties: {
            companies: {
              type: "array",
              description: "Up to 200 companies.",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  aliases: { type: "array", items: { type: "string" }, description: "Other names, e.g. a parent brand, for matching LinkedIn connections" },
                  careers_url: { type: "string" },
                  target_rank: { type: "number", description: "1 = highest priority" },
                  notes: { type: "string", description: "Why this company fits" }
                },
                required: ["name"]
              }
            }
          },
          required: ["companies"]
        }
      },
      {
        name: "list_connections_at",
        description: "Lists Aamir's LinkedIn connections (from his own LinkedIn export) who work at a company, matched by name and the company's aliases.",
        inputSchema: { type: "object", properties: { company: { type: "string" } }, required: ["company"] }
      },
      {
        name: "mark_jobs_unavailable",
        description: "Marks Job Tracker roles whose postings have closed as 'unavailable', which hides them from the board without deleting them. Only roles in 'to_review' or 'wishlist' change; applied, interviewing and other roles are skipped. Pass restore: true to move unavailable roles back to wishlist.",
        inputSchema: {
          type: "object",
          properties: {
            ids: { type: "array", items: { type: "string" }, description: "Job ids from list_jobs, up to 500" },
            restore: { type: "boolean", description: "true moves unavailable roles back to wishlist" },
            reason: { type: "string", description: "Short note for the activity log, e.g. 'posting expired'" }
          },
          required: ["ids"]
        }
      },
      {
        name: "get_job",
        description: "Returns one Job Tracker role in full: job description, career-ops report (report_md), parsed evaluation, notes and any document request. Pass id or url.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string" },
            url: { type: "string" }
          }
        }
      },
      {
        name: "list_doc_requests",
        description: "Lists roles where Aamir pressed 'Build CV + cover letter' in POS, oldest first, with his note and whether he wants to review the plan before the build (docs_review_first). Set include_active to also return requests already in progress or waiting on him.",
        inputSchema: {
          type: "object",
          properties: {
            include_active: { type: "boolean" }
          }
        }
      },
      {
        name: "update_doc_request",
        description: "Reports progress on a document request so POS shows it on the job. Status: in_progress (building), waiting_on_you (plan or question waiting for Aamir in Claude Code), ready (files built; pass files) or failed. message is a one or two sentence note shown in POS. files is a list of { label, path, kind? } with absolute local paths. With status ready, every document (kind cv, cover_letter_pdf, cover_letter_text; worked out from the label if left out; a CV is required) is uploaded to POS storage first. If an upload fails, the request is marked failed and this returns an error: fix the cause and report ready again.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string" },
            status: { type: "string", description: "in_progress, waiting_on_you, ready or failed" },
            message: { type: "string" },
            files: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  label: { type: "string", description: "e.g. Folder, CV, Brochure, Cover letter (text)" },
                  path: { type: "string" },
                  kind: { type: "string", description: "cv, cover_letter_pdf or cover_letter_text. Leave out for the folder." }
                },
                required: ["label", "path"]
              }
            }
          },
          required: ["id", "status"]
        }
      },
      {
        name: "record_skill_gaps",
        description: "Records terms a job ad asks for that Aamir's CVs and confirmed facts don't back up (methods, techniques, tools, domain, credentials, experience) in the POS skill ledger, with one sighting per job. Existing terms (matched by name or alias) get a new sighting instead of a duplicate. Pass mapped_to when the CV already covers the term under another name: it is stored as resolved by wording. Returns the ledger status of every term already known, so approved wording can be used and dont_claim terms avoided.",
        inputSchema: {
          type: "object",
          properties: {
            job_id: { type: "string", description: "POS job id (preferred)" },
            company: { type: "string" },
            role: { type: "string" },
            source: { type: "string", description: "build (default) or career-ops" },
            gaps: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  term: { type: "string", description: "Short canonical name, e.g. 'User story mapping'" },
                  aliases: { type: "array", items: { type: "string" } },
                  category: { type: "string", description: "method, technique, tool, domain, credential, experience or other" },
                  kind: { type: "string", description: "buildable (can be learned or shown) or fixed (experience, background, credentials)" },
                  importance: { type: "string", description: "critical, high, meaningful or nice" },
                  match: { type: "string", description: "missing (default) or partial" },
                  quote: { type: "string", description: "The ad's own words" },
                  mapped_to: { type: "string", description: "Only for wording gaps: the CV term that already covers it" },
                  interview_line: { type: "string", description: "How to handle it in an interview while it stays a gap" },
                  bg_req_key: { type: "string", description: "Matching Brain Gym market requirement key, if any" }
                },
                required: ["term"]
              }
            }
          },
          required: ["gaps"]
        }
      },
      {
        name: "list_skill_ledger",
        description: "Lists the skill ledger with demand counts (jobs asking, by importance). Read it before tailoring: 'approved' entries carry wording Aamir approved for CVs; 'dont_claim' must never appear; 'confirmed' entries wait for Claude to propose wording. status filter accepts a comma-separated list.",
        inputSchema: {
          type: "object",
          properties: {
            status: { type: "string", description: "unreviewed, confirmed, wording_proposed, approved, not_done, learning, dont_claim, resolved_wording (comma-separated)" },
            include_sightings: { type: "boolean" }
          }
        }
      },
      {
        name: "update_skill",
        description: "Updates a skill ledger entry: propose CV wording (proposed_wording; status becomes wording_proposed), set an interview line, recategorise, add aliases, or record evidence Aamir gave in chat (status confirmed). Claude cannot set status 'approved': Aamir approves wording in POS.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string" },
            status: { type: "string" },
            term: { type: "string" },
            aliases: { type: "array", items: { type: "string" } },
            category: { type: "string" },
            kind: { type: "string" },
            mapped_to: { type: "string" },
            evidence_where: { type: "string" },
            evidence_what: { type: "string" },
            evidence_result: { type: "string" },
            proposed_wording: { type: "string" },
            interview_line: { type: "string" },
            bg_req_key: { type: "string" }
          },
          required: ["id"]
        }
      },
      {
        name: "merge_skills",
        description: "Folds a duplicate skill ledger entry into another: its sightings and name become aliases and sightings of keep_id, then it is deleted.",
        inputSchema: {
          type: "object",
          properties: {
            keep_id: { type: "string" },
            merge_id: { type: "string" }
          },
          required: ["keep_id", "merge_id"]
        }
      }
    ]
  };
});

// A tool argument as a string, or undefined
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === "get_lifemap_state") {
      const { nodes, edges } = await fetchLifeMap();
      
      // Build a simple tree representation
      const tree: any = {};
      const domains = nodes.filter(n => n.type === 'domain');
      const projects = nodes.filter(n => n.type === 'project');
      const milestones = nodes.filter(n => n.type === 'milestone');

      const result = domains.map(d => {
        const dProjects = projects.filter(p => p.data.parentId === d.id);
        return {
          id: d.id,
          label: d.data.label,
          type: 'domain',
          projects: dProjects.map(p => {
            const pMilestones = milestones.filter(m => m.data.parentId === p.id);
            return {
              id: p.id,
              label: p.data.label,
              type: 'project',
              milestones: pMilestones.map(m => ({
                id: m.id,
                label: m.data.label,
                type: 'milestone',
                tasks: m.data.tasks?.map((t: any) => ({ id: t.id, text: t.text, completed: t.completed })) || []
              }))
            };
          })
        };
      });

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
      };
    }

    if (name === "create_project") {
      const parent_id = String(args?.parent_id);
      const label = String(args?.label);
      const id = await createProject(parent_id, label);
      return {
        content: [{ type: "text", text: `Successfully created project "${label}" with ID: ${id}` }]
      };
    }

    if (name === "create_milestone") {
      const parent_id = String(args?.parent_id);
      const label = String(args?.label);
      const id = await createMilestone(parent_id, label);
      return {
        content: [{ type: "text", text: `Successfully created milestone "${label}" with ID: ${id}` }]
      };
    }

    if (name === "get_map_outline") {
      return { content: [{ type: "text", text: JSON.stringify(await getMapOutline(), null, 2) }] };
    }

    if (name === "add_task" || name === "add_task_to_node") {
      // add_task_to_node is the older name: a milestone and task_text
      const a = (args ?? {}) as Record<string, unknown>;
      const r = await addTask({
        text: str(a.text) ?? str(a.task_text) ?? '',
        milestone_id: str(a.milestone_id) ?? str(a.node_id),
        project_id: str(a.project_id), domain_id: str(a.domain_id), new_project: str(a.new_project), new_milestone: str(a.new_milestone),
        due_on: str(a.due_on), priority: str(a.priority), notes: str(a.notes), type: str(a.type), owner: str(a.owner),
        external_key: str(a.external_key),
      });
      const made = r.created_project ? ' (new project and milestone)' : r.created_milestone ? ' (new milestone)' : '';
      return {
        content: [{ type: "text", text: r.already_existed
          ? `Already added earlier (same external_key): ${r.path}. Task ID: ${r.task_id}`
          : `Added to ${r.path}${made}, on Today. Task ID: ${r.task_id}, milestone ID: ${r.milestone_id}` }]
      };
    }

    if (name === "list_tasks") {
      const a = (args ?? {}) as Record<string, unknown>;
      const result = await listTasks((str(a.view) ?? 'open') as TaskView, {
        domain_id: str(a.domain_id), project_id: str(a.project_id), milestone_id: str(a.milestone_id), query: str(a.query),
        days: typeof a.days === 'number' ? a.days : undefined, limit: typeof a.limit === 'number' ? a.limit : undefined,
      });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    }

    if (name === "create_domain") {
      const label = String(args?.label);
      const id = await createDomain(label);
      return {
        content: [{ type: "text", text: `Successfully created domain "${label}" with ID: ${id}` }]
      };
    }

    if (name === "update_node") {
      const node_id = String(args?.node_id);
      const label = args?.label ? String(args.label) : undefined;
      const status = args?.status ? String(args.status) : undefined;
      const manual_status_override = args?.manual_status_override !== undefined ? Boolean(args.manual_status_override) : undefined;
      const kind = args?.kind ? String(args.kind) : undefined;
      const repo_url = args?.repo_url ? String(args.repo_url) : undefined;
      
      await updateNode(node_id, label, status, manual_status_override, kind, repo_url, undefined);
      return {
        content: [{ type: "text", text: `Successfully updated node ${node_id}` }]
      };
    }

    if (name === "update_task") {
      const a = (args ?? {}) as Record<string, unknown>;
      const strOrNull = (v: unknown) => (v === null ? null : str(v));
      const after = await updateTaskById({
        task_id: String(a.task_id), node_id: str(a.node_id), text: str(a.text),
        completed: typeof a.completed === 'boolean' ? a.completed : undefined, status: str(a.status),
        priority: 'priority' in a ? strOrNull(a.priority) : undefined, due_on: 'due_on' in a ? strOrNull(a.due_on) : undefined,
        today: typeof a.today === 'boolean' ? a.today : undefined, notes: 'notes' in a ? strOrNull(a.notes) : undefined,
        type: str(a.type), owner: str(a.owner), position: typeof a.position === 'number' ? a.position : undefined,
        move_to_milestone_id: str(a.move_to_milestone_id),
      });
      return { content: [{ type: "text", text: `Updated: ${JSON.stringify(after)}` }] };
    }

    if (name === "delete_node") {
      const node_id = String(args?.node_id);
      await deleteNode(node_id);
      return {
        content: [{ type: "text", text: `Successfully deleted node ${node_id} and its children` }]
      };
    }

    if (name === "delete_task") {
      const task_id = String(args?.task_id);
      await deleteTaskById(task_id, args?.node_id ? String(args.node_id) : undefined);
      return { content: [{ type: "text", text: `Deleted task ${task_id}` }] };
    }

    if (name === "get_project") {
      const project_id = String(args?.project_id);
      const project = await getProject(project_id);
      return {
        content: [{ type: "text", text: JSON.stringify(project, null, 2) }]
      };
    }

    if (name === "search_map") {
      const query = String(args?.query);
      const project_id = args?.project_id ? String(args.project_id) : undefined;
      const results = await searchMap(query, project_id);
      return {
        content: [{ type: "text", text: JSON.stringify(results, null, 2) }]
      };
    }

    if (name === "get_activity") {
      const limit = args?.limit ? Number(args.limit) : 50;
      const project_id = args?.project_id ? String(args.project_id) : undefined;
      const actor = args?.actor ? String(args.actor) : undefined;
      const activity = await getActivity(limit, project_id, actor);
      return {
        content: [{ type: "text", text: JSON.stringify(activity, null, 2) }]
      };
    }

    if (name === "get_needs_you") {
      const needsYou = await getNeedsYou();
      return {
        content: [{ type: "text", text: JSON.stringify(needsYou, null, 2) }]
      };
    }

    if (name === "create_subtree") {
      const parent_id = String(args?.parent_id);
      const nodes = args?.nodes as any[];
      const addedIds = await createSubtree(parent_id, nodes);
      return {
        content: [{ type: "text", text: `Successfully created subtree. IDs: ${addedIds.join(', ')}` }]
      };
    }

    if (name === "apply_template") {
      const template_name = String(args?.template_name);
      const label = String(args?.label);
      const parent_id = String(args?.parent_id);
      const id = await applyTemplate(template_name, label, parent_id);
      return {
        content: [{ type: "text", text: `Successfully applied template "${template_name}" as "${label}" under ${parent_id}. Top node ID: ${id}` }]
      };
    }

    if (name === "add_relation") {
      const source_id = String(args?.source_id);
      const target_id = String(args?.target_id);
      const relation_type = String(args?.relation_type);
      await addRelation(source_id, target_id, relation_type);
      return {
        content: [{ type: "text", text: `Successfully added ${relation_type} relation.` }]
      };
    }

    if (name === "remove_relation") {
      const source_id = String(args?.source_id);
      const target_id = String(args?.target_id);
      const relation_type = args?.relation_type ? String(args.relation_type) : undefined;
      await removeRelation(source_id, target_id, relation_type);
      return {
        content: [{ type: "text", text: `Successfully removed relation.` }]
      };
    }

    if (name === "create_project_brief") {
      const node_id = String(args?.node_id);
      const fields = args?.fields as any;
      await createProjectBrief(node_id, fields);
      return { content: [{ type: "text", text: `Successfully created project brief.` }] };
    }
    
    if (name === "update_project_brief") {
      const node_id = String(args?.node_id);
      const fields = args?.fields as any;
      const reason = args?.reason ? String(args.reason) : undefined;
      const res = await updateProjectBrief(node_id, fields, reason);
      return { content: [{ type: "text", text: `Update processed. Applied fields: ${res.applied.join(', ')}. Queued suggestions: ${res.queued.join(', ')}.` }] };
    }
    
    if (name === "append_to_brief_list") {
      const node_id = String(args?.node_id);
      const list_name = String(args?.list_name);
      const item = args?.item as any;
      const external_key = args?.external_key ? String(args.external_key) : undefined;
      const res = await appendToBriefList(node_id, list_name, item, external_key);
      return { content: [{ type: "text", text: res.message }] };
    }
    
    if (name === "resolve_brief_suggestion") {
      const suggestion_id = String(args?.suggestion_id);
      const accept = Boolean(args?.accept);
      const res = await resolveBriefSuggestion(suggestion_id, accept);
      return { content: [{ type: "text", text: `Suggestion ${res.status}.` }] };
    }
    
    if (name === "get_project_brief") {
      const node_id = String(args?.node_id);
      const sections = args?.sections as string[] | undefined;
      const res = await getProjectBrief(node_id, sections);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    
    if (name === "list_project_briefs") {
      const res = await listProjectBriefs();
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    
    if (name === "search_briefs") {
      const query = String(args?.query);
      const res = await searchBriefs(query);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    
    if (name === "get_brief_history") {
      const node_id = String(args?.node_id);
      const field = args?.field ? String(args.field) : undefined;
      const res = await getBriefHistory(node_id, field);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
    
    if (name === "render_brief") {
      const node_id = String(args?.node_id);
      const variant = String(args?.variant);
      const res = await renderBrief(node_id, variant);
      return { content: [{ type: "text", text: res }] };
    }

    if (name === "upsert_jobs") {
      const res = await upsertJobs((args as any)?.jobs);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "list_jobs") {
      const a = (args ?? {}) as any;
      const res = await listJobs({ status: a.status ? String(a.status) : undefined, source: a.source ? String(a.source) : undefined, limit: a.limit });
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "save_docs_plan") {
      const res = await saveDocsPlan((args ?? {}) as any);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "list_job_queue") {
      const res = await listJobQueue({ includeActive: Boolean((args as any)?.include_active) });
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "update_job_queue_item") {
      const res = await updateJobQueueItem((args ?? {}) as any);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "upsert_contacts") {
      const res = await upsertContacts((args as any)?.contacts);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "list_contacts") {
      const a = (args ?? {}) as any;
      const res = await listContacts({ contactId: a.contact_id ? String(a.contact_id) : undefined, jobId: a.job_id ? String(a.job_id) : undefined, company: a.company ? String(a.company) : undefined, kind: a.kind ? String(a.kind) : undefined, status: a.status ? String(a.status) : undefined, noJob: a.no_job === true });
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "add_message_drafts") {
      const res = await addMessageDrafts((args as any)?.drafts);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "upsert_target_companies") {
      const res = await upsertTargetCompanies((args as any)?.companies);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "list_connections_at") {
      const res = await listConnectionsAt(String((args as any)?.company ?? ''));
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "mark_jobs_unavailable") {
      const res = await markJobsUnavailable((args ?? {}) as any);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "get_job") {
      const a = (args ?? {}) as any;
      const res = await getJob({ id: a.id ? String(a.id) : undefined, url: a.url ? String(a.url) : undefined });
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "list_doc_requests") {
      const res = await listDocRequests({ includeActive: Boolean((args as any)?.include_active) });
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "update_doc_request") {
      const res = await updateDocRequest((args ?? {}) as any);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "record_skill_gaps") {
      const res = await recordSkillGaps((args ?? {}) as any);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "list_skill_ledger") {
      const a = (args ?? {}) as any;
      const res = await listSkillLedger({ status: a.status ? String(a.status) : undefined, includeSightings: Boolean(a.include_sightings) });
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "update_skill") {
      const res = await updateSkill((args ?? {}) as any);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    if (name === "merge_skills") {
      const res = await mergeSkills((args ?? {}) as any);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }

    throw new Error(`Unknown tool: ${name}`);

  } catch (error: any) {
    return {
      content: [{ type: "text", text: `Error executing tool ${name}: ${error.message}` }],
      isError: true
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("POS MCP Server running on stdio");
}

main().catch(console.error);
