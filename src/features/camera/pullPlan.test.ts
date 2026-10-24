import type { Known } from '@/features/import/plan';
import type { CameraContent } from './contents';
import { planAutoPull } from './pullPlan';

const content = (id: number, created: number, names: string[]): CameraContent => ({
  contentId: id,
  createdUtc: created,
  files: names.map((name, i) => ({
    fileId: i + 1, path: `A:/DCIM/100MSDCF/${name}`, name, folder: '100MSDCF', format: 0,
    kind: name.endsWith('.ARW') ? ('raw' as const) : ('jpeg' as const), size: name.endsWith('.ARW') ? 26_000_000 : 5_000_000, modified: created,
  })),
});
const known = (...c: CameraContent[]): Known => new Map(c.flatMap((x) => x.files).map((f) => [`${f.name}|${f.size}`, [f.modified]]));

const a = content(1, 1000, ['DSC00001.JPG', 'DSC00001.ARW']);
const b = content(2, 3000, ['DSC00002.JPG']);
const c = content(3, 2000, ['DSC00003.JPG', 'DSC00003.ARW']);
const none: Known = new Map();

describe('planAutoPull', () => {
  it('does nothing when off', () => {
    expect(planAutoPull([a, b], none, none, 'off', 0)).toEqual({ previews: [], originals: [] });
  });

  it('previews mode: new shots only, newest first, no originals', () => {
    const plan = planAutoPull([a, b, c], known(c), none, 'previews', 0);
    expect(plan.previews.map((x) => x.contentId)).toEqual([2, 1]);
    expect(plan.originals).toEqual([]);
  });

  it('jpeg mode pulls JPEGs, raw mode ARWs, raw+jpeg both, newest first', () => {
    const names = (mode: 'jpeg' | 'raw' | 'raw+jpeg') => planAutoPull([a, b, c], none, none, mode, 0).originals.map((f) => f.name);
    expect(names('jpeg')).toEqual(['DSC00002.JPG', 'DSC00003.JPG', 'DSC00001.JPG']);
    expect(names('raw')).toEqual(['DSC00003.ARW', 'DSC00001.ARW']);
    expect(names('raw+jpeg')).toEqual(['DSC00002.JPG', 'DSC00003.JPG', 'DSC00003.ARW', 'DSC00001.JPG', 'DSC00001.ARW']);
  });

  it('is resumable: files whose original is already here are skipped', () => {
    const plan = planAutoPull([a, b, c], known(a, b, c), known(b, c), 'jpeg', 0);
    expect(plan.previews).toEqual([]);
    expect(plan.originals.map((f) => f.name)).toEqual(['DSC00001.JPG']);
  });

  it('since: older shots are not new, but known preview rows still get their original', () => {
    const plan = planAutoPull([a, b, c], known(a), none, 'jpeg', 2500);
    expect(plan.previews.map((x) => x.contentId)).toEqual([2]);
    expect(plan.originals.map((f) => f.name)).toEqual(['DSC00002.JPG', 'DSC00001.JPG']);
  });
});
