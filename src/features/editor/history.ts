import { NEUTRAL_RECIPE, mergeRecipe, type Recipe, type RecipePatch } from './recipe';

export const MAX_HISTORY = 100;

/** `pending` is the state before an uncommitted drag; commit turns it into one undo step. */
export type History = { past: Recipe[]; present: Recipe; future: Recipe[]; pending: Recipe | null };

export type HistoryAction =
  | { type: 'set'; key: keyof Recipe; value: Recipe[keyof Recipe]; commit?: boolean }
  | { type: 'patch'; patch: RecipePatch; commit?: boolean }
  | { type: 'commit' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset' };

export const initHistory = (present: Recipe = NEUTRAL_RECIPE): History => ({ past: [], present, future: [], pending: null });

const same = (a: Recipe, b: Recipe) => JSON.stringify(a) === JSON.stringify(b);

function commit(s: History): History {
  if (!s.pending) return s;
  if (same(s.pending, s.present)) return { ...s, pending: null };
  return { past: [...s.past, s.pending].slice(-MAX_HISTORY), present: s.present, future: [], pending: null };
}

function change(s: History, patch: RecipePatch, doCommit = true): History {
  const next = { ...s, pending: s.pending ?? s.present, present: mergeRecipe(s.present, patch) };
  return doCommit ? commit(next) : next;
}

export function historyReducer(s: History, a: HistoryAction): History {
  switch (a.type) {
    case 'set':
      return change(s, { [a.key]: a.value }, a.commit);
    case 'patch':
      return change(s, a.patch, a.commit);
    case 'commit':
      return commit(s);
    case 'undo': {
      if (s.pending) return { ...s, present: s.pending, pending: null }; // abandon the in-flight drag
      const prev = s.past.at(-1);
      return prev ? { past: s.past.slice(0, -1), present: prev, future: [s.present, ...s.future], pending: null } : s;
    }
    case 'redo': {
      const [next, ...rest] = s.future;
      return next ? { past: [...s.past, s.present].slice(-MAX_HISTORY), present: next, future: rest, pending: null } : s;
    }
    case 'reset':
      return commit({ ...s, pending: s.pending ?? s.present, present: NEUTRAL_RECIPE });
  }
}
