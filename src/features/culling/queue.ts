import { analyze } from 'image-engine';
import { create } from 'zustand';
import { bumpLibrary } from '@/features/library/store';
import { burstCandidates, countPending, pendingForAnalysis, saveAnalysis, writeBursts } from './repo';
import { groupBursts, toRow } from './score';

/** Progress of the background analysis, for the library header and the import summary. */
export const useCulling = create<{ running: boolean; done: number; total: number }>(() => ({ running: false, done: 0, total: 0 }));

const BATCH = 20;
const BUMP_EVERY = 10;
let active: Promise<void> | null = null;

async function run() {
  const failed: string[] = [];
  const days = new Set<string>();
  let done = 0;
  useCulling.setState({ running: true, done: 0, total: 0 });
  useCulling.setState({ total: await countPending(failed) });
  try {
    do {
      for (;;) {
        const batch = await pendingForAnalysis(failed, BATCH);
        if (!batch.length) break;
        for (const p of batch) {
          try {
            await saveAnalysis(p.id, toRow(await analyze(p.uri)));
            days.add(p.day);
          } catch (e) {
            console.warn('analysis failed', p.id, e);
            failed.push(p.id);
            await saveAnalysis(p.id, null);
          }
          done++;
          useCulling.setState({ done });
          if (done % BUMP_EVERY === 0) bumpLibrary();
        }
        useCulling.setState({ total: done + (await countPending(failed)) }); // imports may have added photos meanwhile
      }
      const candidates = await burstCandidates([...days]);
      await writeBursts(candidates.map((c) => c.id), groupBursts(candidates));
      days.clear();
    } while ((await countPending(failed)) > 0);
  } finally {
    useCulling.setState({ running: false });
    bumpLibrary();
  }
}

/** Analyses new and unanalysed photos one at a time (UI never waits), then groups bursts. Calls while running join the active run. */
export function kickAnalysis(): Promise<void> {
  active ??= run()
    .catch((e) => console.warn('culling failed', e))
    .finally(() => {
      active = null;
    });
  return active;
}
