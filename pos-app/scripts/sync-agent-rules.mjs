// Copies agent-rules/task-placement.md into a module the hosted POS connector (Supabase Edge Function)
// can import: Edge Functions can't import a .md file. taskRules.test.ts fails when the copy is stale.
//   node scripts/sync-agent-rules.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const rules = readFileSync(new URL('../agent-rules/task-placement.md', import.meta.url), 'utf8');
writeFileSync(
    new URL('../supabase/functions/_shared/taskRules.ts', import.meta.url),
    `// Generated from agent-rules/task-placement.md by scripts/sync-agent-rules.mjs. Edit the .md, then re-run.\nexport const TASK_PLACEMENT_RULES = ${JSON.stringify(rules)};\n`,
);
console.log('taskRules.ts updated');
