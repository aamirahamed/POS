// Drafts the Brain Gym story bank from Aamir's career material in private/ (gitignored), in two steps
// so a person reviews the stories before they reach the database:
//
//   npx --yes tsx scripts/seed-stories.ts draft [out.json]   writes the drafted stories to a file
//   npx --yes tsx scripts/seed-stories.ts apply <file.json>  inserts that file's stories
//
// draft reads GEMINI_API_KEY from supabase/functions/.env. apply needs SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY and STORY_USER_ID in the environment, and refuses if stories already exist.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { draftStoryBank, Story } from '../supabase/functions/bg-stories/builder.ts';

const PRIVATE = new URL('../../private/', import.meta.url);
// The CV is the newest and most careful; listed first because it wins where sources disagree
const SOURCES = ['cv_v2.md', 'Aamir_Ahamed_Full_Profile.md', 'story_bank_seed.md', 'portfolio_export.md'];

const draft = async (out: string) => {
    const apiKey = process.env.GEMINI_API_KEY ?? readFileSync(new URL('../supabase/functions/.env', import.meta.url), 'utf8')
        .split('\n').find(l => l.startsWith('GEMINI_API_KEY='))?.slice('GEMINI_API_KEY='.length).trim();
    if (!apiKey) throw new Error('No GEMINI_API_KEY');

    const files = SOURCES.filter(f => existsSync(new URL(f, PRIVATE)));
    const material = [
        'Where these sources disagree (titles, dates, numbers), the first one, the CV, is current and correct.',
        ...files.map(f => `===== ${f} =====\n${readFileSync(new URL(f, PRIVATE), 'utf8')}`),
    ].join('\n\n');
    const seed = files.includes('story_bank_seed.md') ? readFileSync(new URL('story_bank_seed.md', PRIVATE), 'utf8') : '';
    const openQuestions = seed.split('## Open questions for Aamir')[1]?.trim() ?? '';

    console.log(`Drafting from ${files.join(', ')} (${Math.round(material.length / 1000)}k chars)…`);
    const stories = await draftStoryBank(apiKey, material, openQuestions);
    writeFileSync(out, JSON.stringify(stories, null, 2));
    console.log(`${stories.length} stories → ${out}`);
    for (const s of stories) console.log(`  [${s.strength.padEnd(6)}] ${s.title} (${s.competencies.join(', ')}) ${s.gaps.length ? `· ${s.gaps.length} question${s.gaps.length > 1 ? 's' : ''}` : ''}`);
};

const apply = async (file: string) => {
    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STORY_USER_ID } = process.env;
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !STORY_USER_ID) throw new Error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and STORY_USER_ID');
    const stories: Story[] = JSON.parse(readFileSync(file, 'utf8'));
    const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { count } = await db.from('bg_stories').select('*', { count: 'exact', head: true }).eq('user_id', STORY_USER_ID);
    if (count) throw new Error(`${count} stories already exist; not overwriting them`);
    const { error } = await db.from('bg_stories').insert(stories.map((s, i) => ({ ...s, user_id: STORY_USER_ID, position: i })));
    if (error) throw error;
    console.log(`Inserted ${stories.length} stories`);
};

const [cmd, arg] = process.argv.slice(2);
(cmd === 'draft' ? draft(arg ?? 'story-bank-draft.json') : cmd === 'apply' && arg ? apply(arg) : Promise.reject(new Error('Usage: draft [out.json] | apply <file.json>')))
    .catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
