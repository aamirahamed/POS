import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The hosted connector (supabase/functions/pos-mcp) can't import the .md, so it uses a generated copy
describe('task placement rules', () => {
    it('the hosted connector has the current rules (run: node scripts/sync-agent-rules.mjs)', () => {
        const source = readFileSync(new URL('../../agent-rules/task-placement.md', import.meta.url), 'utf8');
        const copy = readFileSync(new URL('../../supabase/functions/_shared/taskRules.ts', import.meta.url), 'utf8');
        expect(copy).toContain(`export const TASK_PLACEMENT_RULES = ${JSON.stringify(source)};`);
    });
});
