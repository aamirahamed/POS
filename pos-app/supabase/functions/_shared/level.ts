// The roles and seniority Brain Gym prepares for. Interview questions, grading and the market analysis are
// pitched here, so a question never assumes a scope he hasn't held. Change these strings when the target moves.
// Senior BA is the primary track; PM is the second.

export type Track = 'ba' | 'pm';
export const TRACKS: Track[] = ['ba', 'pm'];

export const ROLE_NAME: Record<Track, string> = { ba: 'business analyst', pm: 'product manager' };

export const TARGET_LEVELS: Record<Track, string> = {
  ba: `TARGET LEVEL: Business Analyst to Senior Business Analyst, mostly Senior BA. Not Lead or Principal BA, BA manager or practice lead.
Pitch it at this level:
- Questions a Senior BA would answer from experience: running elicitation with many stakeholders, owning the requirements for a project or system change, redesigning a process, working inside an agile delivery team.
- Scenarios at project or system scope (a new claims system, a process change across two departments, a regulatory change), not enterprise architecture or portfolio strategy.
- Keep the difficulty real: competing stakeholders, regulation, legacy systems and incomplete information, as Australian banks, insurers, government and tech companies set them.`,
  pm: `TARGET LEVEL: Associate PM to Product Manager (mid-level), not Senior, Group, Principal or Director.
Pitch it at this level:
- Questions he could answer from the experience of a PM with a couple of years in the role: owning a feature or product area, working with one cross-functional team.
- Never cast him as a Principal PM, Head of Product, VP or CPO, and never ask for company-wide or multi-year portfolio strategy.
- Strategy questions stay at product or feature scope (e.g. "should we build X, and how would you know it worked?"), not "defend the company's moat for 3 years".
- Keep the difficulty real: clear, specific questions that a strong mid-level candidate could answer well in the time.`,
};

// The PM level, for code that predates tracks
export const TARGET_LEVEL = TARGET_LEVELS.pm;
