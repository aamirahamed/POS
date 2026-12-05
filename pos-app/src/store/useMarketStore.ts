import { create } from 'zustand';
import { isRunActive, isRunStalled, MarketPosting, MarketRequirement, MarketRun } from '@/modules/brain-gym/market';
import { fetchMarketMatrix, fetchMarketRuns, rerateMarket, startMarketRun } from '@/services/brainGymService';

interface MarketState {
    latest: MarketRun | null;
    lastDone: MarketRun | null;
    requirements: MarketRequirement[];
    postings: MarketPosting[];
    loaded: boolean;
    error: string | null;
    starting: boolean;

    load: () => Promise<void>;
    refresh: () => Promise<void>; // collect new postings and rebuild everything
    rerate: () => Promise<void>; // rebuild the matrix and readiness from postings already collected
}

const running = (run: MarketRun | null) => isRunActive(run) && !isRunStalled(run);
let polling = false;

export const useMarketStore = create<MarketState>((set) => {
    // Follows a run until it finishes, then reloads the matrix
    const poll = async () => {
        if (polling) return;
        polling = true;
        try {
            while (true) {
                await new Promise(r => setTimeout(r, 6_000));
                const runs = await fetchMarketRuns();
                set(runs);
                if (!running(runs.latest)) break;
            }
            set(await fetchMarketMatrix());
        } catch (e) {
            set({ error: e instanceof Error ? e.message : 'Failed to follow the run' });
        } finally {
            polling = false;
        }
    };

    const start = async (call: () => Promise<unknown>) => {
        set({ starting: true, error: null });
        try {
            await call();
            set(await fetchMarketRuns());
            void poll();
        } catch (e) {
            set({ error: e instanceof Error ? e.message : 'Failed to start' });
        } finally {
            set({ starting: false });
        }
    };

    return {
        latest: null,
        lastDone: null,
        requirements: [],
        postings: [],
        loaded: false,
        error: null,
        starting: false,

        load: async () => {
            try {
                const [runs, matrix] = await Promise.all([fetchMarketRuns(), fetchMarketMatrix()]);
                set({ ...runs, ...matrix, loaded: true, error: null });
                if (running(runs.latest)) void poll();
            } catch (e) {
                set({ error: e instanceof Error ? e.message : 'Failed to load the market analysis', loaded: true });
            }
        },

        refresh: () => start(startMarketRun),
        rerate: () => start(rerateMarket),
    };
});
