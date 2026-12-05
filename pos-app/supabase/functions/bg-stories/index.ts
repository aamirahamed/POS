// Supabase Edge Function: bg-stories
// The Story Builder, for the story bank in the app. Logic in builder.ts.
//   { action: 'add', notes }                    -> a new STAR story from rough notes
//   { action: 'answer', storyId, gapId, answer } -> folds his answer to a follow-up question into the story
// The bank itself is drafted once from his career material by scripts/seed-stories.ts.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { applyAnswer, Gap, Story, storyFromNotes } from './builder.ts';

const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const STORY_COLUMNS = 'id, title, context, situation, task, action, result, competencies, strength, gaps, answered, position';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    if (!GEMINI_API_KEY) return json({ error: 'The Story Builder is not configured' }, 503);
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Missing authorization header' }, 401);
    // Acts as the signed-in user, so RLS limits it to their own stories
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return json({ error: 'Unauthorized' }, 401);

    const body = await req.json();

    if (body.action === 'add') {
      const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
      if (notes.length < 40) return json({ error: 'Write a few sentences about what happened first' }, 400);
      const { data: existing } = await supabase.from('bg_stories').select('title, position');
      const story = await storyFromNotes(GEMINI_API_KEY, notes, (existing ?? []).map(s => s.title));
      const position = Math.max(-1, ...(existing ?? []).map(s => s.position)) + 1;
      const { data, error } = await supabase.from('bg_stories')
        .insert({ ...story, user_id: user.id, position, answered: [{ question: 'Your notes', answer: notes, at: new Date().toISOString() }] })
        .select(STORY_COLUMNS).single();
      if (error) throw error;
      return json({ story: data });
    }

    if (body.action === 'answer') {
      const { storyId, gapId } = body;
      const answer = typeof body.answer === 'string' ? body.answer.trim() : '';
      if (typeof storyId !== 'string' || typeof gapId !== 'string' || !answer) return json({ error: 'storyId, gapId and answer are required' }, 400);
      const { data: row } = await supabase.from('bg_stories').select(STORY_COLUMNS).eq('id', storyId).maybeSingle();
      if (!row) return json({ error: 'Story not found' }, 404);
      const gap = (row.gaps as Gap[]).find(g => g.id === gapId);
      if (!gap) return json({ error: 'That question has already been answered' }, 409);

      const updated = await applyAnswer(GEMINI_API_KEY, row as unknown as Story, gap, answer);
      const { data, error } = await supabase.from('bg_stories')
        .update({
          ...updated,
          answered: [...(row.answered ?? []), { question: gap.question, answer, at: new Date().toISOString() }],
          updated_at: new Date().toISOString(),
        })
        .eq('id', storyId).select(STORY_COLUMNS).single();
      if (error) throw error;
      return json({ story: data });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error('bg-stories error:', e);
    return json({ error: e instanceof Error ? e.message : 'Story Builder failed' }, 500);
  }
});
