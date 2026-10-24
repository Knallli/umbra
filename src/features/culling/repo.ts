import { getDb, toAbs } from '@/lib/db';
import { bumpLibrary } from '@/features/library/store';
import { ANALYSIS_VERSION, parsePrint, SHARP_MIN, type AnalysisRow, type Burst, type BurstItem } from './score';

/** Grid entries only: the RAW half of a RAW+JPEG pair is covered by its JPEG. */
const ENTRY = "NOT (kind = 'raw' AND pair_id IS NOT NULL)";
const day = (r: { capture_date: string | null; created_at: string }) => (r.capture_date ?? r.created_at).slice(0, 10);

/** Photos with a local original that still need analysis (never analysed, failed earlier, or an older algorithm), newest first. */
export async function pendingForAnalysis(skip: string[], limit: number): Promise<{ id: string; uri: string; day: string }[]> {
  const rows = await (await getDb()).getAllAsync<{ id: string; local_uri: string; capture_date: string | null; created_at: string }>(
    `SELECT id, local_uri, capture_date, created_at FROM photos
     WHERE local_uri IS NOT NULL AND ${ENTRY} AND (analysis_version IS NULL OR analysis_version < ?)
       ${skip.length ? `AND id NOT IN (${skip.map(() => '?').join(',')})` : ''}
     ORDER BY COALESCE(capture_date, created_at) DESC LIMIT ?`,
    [ANALYSIS_VERSION, ...skip, limit],
  );
  return rows.map((r) => ({ id: r.id, uri: toAbs(r.local_uri)!, day: day(r) }));
}

export async function countPending(skip: string[]): Promise<number> {
  const row = await (await getDb()).getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM photos
     WHERE local_uri IS NOT NULL AND ${ENTRY} AND (analysis_version IS NULL OR analysis_version < ?)
       ${skip.length ? `AND id NOT IN (${skip.map(() => '?').join(',')})` : ''}`,
    [ANALYSIS_VERSION, ...skip],
  );
  return row?.n ?? 0;
}

/** Stores the analysis; null marks a failed photo (version -1: all signals unknown, retried on the next launch). */
export async function saveAnalysis(id: string, a: AnalysisRow | null) {
  await (await getDb()).runAsync(
    `UPDATE photos SET analysis_version = ?, aesthetics = ?, sharpness = ?, faces = ?, eyes_closed = ?, face_quality = ?, quality = ?, feature_print = ?
     WHERE id = ?`,
    a
      ? [a.version, a.aesthetics, a.sharpness, a.faces, a.eyesClosed, a.faceQuality, a.quality, a.featurePrint, id]
      : [-1, null, null, null, null, null, null, null, id],
  );
}

/** Analysed grid entries captured on the given days, as burst candidates. */
export async function burstCandidates(days: string[]): Promise<BurstItem[]> {
  if (!days.length) return [];
  const rows = await (await getDb()).getAllAsync<Record<string, any>>(
    `SELECT id, file_name, capture_date, created_at, quality, sharpness, eyes_closed, feature_print FROM photos
     WHERE analysis_version >= 1 AND ${ENTRY} AND substr(COALESCE(capture_date, created_at), 1, 10) IN (${days.map(() => '?').join(',')})`,
    days,
  );
  return rows.map((r) => {
    const t = Date.parse(r.capture_date ?? r.created_at);
    return {
      id: r.id, fileName: r.file_name, t: Number.isNaN(t) ? null : t, print: parsePrint(r.feature_print),
      quality: r.quality, sharpness: r.sharpness, eyesClosed: r.eyes_closed ?? 0,
    };
  });
}

/** Writes `bursts` for exactly the photos in `candidates`: everyone else in the set is a single again. Only changed rows are touched. */
export async function writeBursts(candidates: string[], bursts: Burst[]): Promise<number> {
  if (!candidates.length) return 0;
  const db = await getDb();
  const want = new Map<string, { burstId: string; best: number }>();
  for (const b of bursts) for (const id of b.ids) want.set(id, { burstId: b.burstId, best: id === b.bestId ? 1 : 0 });
  const have = await db.getAllAsync<{ id: string; burst_id: string | null; burst_best: number | null }>(
    `SELECT id, burst_id, burst_best FROM photos WHERE id IN (${candidates.map(() => '?').join(',')})`,
    candidates,
  );
  let changed = 0;
  await db.withTransactionAsync(async () => {
    for (const r of have) {
      const w = want.get(r.id);
      if ((w?.burstId ?? null) === r.burst_id && (w?.best ?? null) === r.burst_best) continue;
      await db.runAsync('UPDATE photos SET burst_id = ?, burst_best = ? WHERE id = ?', [w?.burstId ?? null, w?.best ?? null, r.id]);
      changed++;
    }
  });
  if (changed) bumpLibrary();
  return changed;
}

export type SessionStats = { total: number; analyzed: number; bursts: number; blurry: number; eyesClosed: number };

/** Culling numbers of one import session (grid entries; rejected photos are not suggestions). */
export async function sessionStats(sessionId: string): Promise<SessionStats> {
  const row = await (await getDb()).getFirstAsync<Record<string, number | null>>(
    `SELECT COUNT(*) AS total, SUM(analysis_version IS NOT NULL) AS analyzed, SUM(burst_best = 1) AS bursts,
       SUM(sharpness < ${SHARP_MIN} AND flag IS NOT 'reject') AS blurry, SUM(eyes_closed > 0 AND flag IS NOT 'reject') AS eyes
     FROM photos WHERE session_id = ? AND ${ENTRY}`,
    [sessionId],
  );
  return { total: row?.total ?? 0, analyzed: row?.analyzed ?? 0, bursts: row?.bursts ?? 0, blurry: row?.blurry ?? 0, eyesClosed: row?.eyes ?? 0 };
}

/** Flags the unflagged blurry photos of a session as rejected and returns their ids (for undo). Never deletes. */
export async function rejectBlurry(sessionId: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM photos WHERE session_id = ? AND ${ENTRY} AND sharpness < ${SHARP_MIN} AND flag IS NULL`,
    [sessionId],
  );
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  // a RAW+JPEG pair is flagged on both halves, like setFlag
  await db.runAsync(`UPDATE photos SET flag = 'reject' WHERE id IN (${ids.map(() => '?').join(',')}) OR pair_id IN (${ids.map(() => '?').join(',')})`, [...ids, ...ids]);
  bumpLibrary();
  return ids;
}

/** Undo for rejectBlurry: clears the flag again (those photos had none). */
export async function unrejectMany(ids: string[]) {
  if (!ids.length) return;
  const marks = ids.map(() => '?').join(',');
  await (await getDb()).runAsync(`UPDATE photos SET flag = NULL WHERE flag = 'reject' AND (id IN (${marks}) OR pair_id IN (${marks}))`, [...ids, ...ids]);
  bumpLibrary();
}
