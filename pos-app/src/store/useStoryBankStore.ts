import { create } from 'zustand';
import { BgStory } from '@/modules/brain-gym/stories';
import { addStoryFromNotes, answerStoryGap, deleteStory, fetchStories, StoryEdit, updateStory } from '@/services/brainGymService';

interface StoryBankState {
    stories: BgStory[];
    loaded: boolean;
    error: string | null;
    answering: Record<string, boolean>; // gapId -> the Story Builder is folding the answer in
    adding: boolean;

    load: () => Promise<void>;
    save: (id: string, edit: StoryEdit) => Promise<void>;
    remove: (id: string) => Promise<void>;
    answer: (storyId: string, gapId: string, answer: string) => Promise<void>;
    skipGap: (storyId: string, gapId: string) => Promise<void>;
    addFromNotes: (notes: string) => Promise<BgStory>;
}

const replace = (stories: BgStory[], story: BgStory) => stories.map(s => (s.id === story.id ? story : s));

export const useStoryBankStore = create<StoryBankState>((set, get) => ({
    stories: [],
    loaded: false,
    error: null,
    answering: {},
    adding: false,

    load: async () => {
        try {
            set({ stories: await fetchStories(), loaded: true, error: null });
        } catch (e) {
            set({ error: e instanceof Error ? e.message : 'Failed to load stories', loaded: true });
        }
    },

    save: async (id, edit) => {
        const story = await updateStory(id, edit);
        set(state => ({ stories: replace(state.stories, story) }));
    },

    remove: async (id) => {
        await deleteStory(id);
        set(state => ({ stories: state.stories.filter(s => s.id !== id) }));
    },

    answer: async (storyId, gapId, answer) => {
        set(state => ({ answering: { ...state.answering, [gapId]: true } }));
        try {
            const story = await answerStoryGap(storyId, gapId, answer);
            set(state => ({ stories: replace(state.stories, story) }));
        } finally {
            set(state => ({ answering: { ...state.answering, [gapId]: false } }));
        }
    },

    skipGap: async (storyId, gapId) => {
        const story = get().stories.find(s => s.id === storyId);
        if (!story) return;
        await get().save(storyId, { gaps: story.gaps.filter(g => g.id !== gapId) });
    },

    addFromNotes: async (notes) => {
        set({ adding: true });
        try {
            const story = await addStoryFromNotes(notes);
            set(state => ({ stories: [...state.stories, story] }));
            return story;
        } finally {
            set({ adding: false });
        }
    },
}));
