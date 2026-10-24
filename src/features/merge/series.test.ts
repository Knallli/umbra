import { bracketNeighbours, mergeBlock, exposureSpread, seriesIssues, suggestMode, type Frame } from './series';

const frame = (over: Partial<Frame['metadata'] & { captureDate: string }> = {}, size = 6000): Frame => {
  const { captureDate, ...m } = over;
  return { captureDate: captureDate ?? '2026-10-24T12:00:00+02:00', width: size, height: 4000, metadata: { width: size, height: 4000, focalLength: 35, aperture: 8, iso: 100, exposureTime: 1 / 125, exposureBias: 0, ...m } };
};

describe('suggestMode', () => {
  it('picks HDR when the shutter steps by 2 EV', () => {
    const f = [frame({ exposureTime: 1 / 500 }), frame({ exposureTime: 1 / 125 }), frame({ exposureTime: 1 / 30 })];
    expect(exposureSpread(f)).toBeCloseTo(4, 0);
    expect(suggestMode(f)).toBe('hdr');
  });
  it('picks HDR from the EXIF bias alone and from aperture changes', () => {
    expect(suggestMode([frame({ exposureBias: -1 }), frame({ exposureBias: 1 })])).toBe('hdr');
    expect(suggestMode([frame({ aperture: 4 }), frame({ aperture: 8 })])).toBe('hdr');
  });
  it('picks focus stacking for identical exposure and for a spread below 0.7 EV', () => {
    expect(suggestMode([frame(), frame(), frame()])).toBe('focus');
    expect(suggestMode([frame({ exposureBias: 0 }), frame({ exposureBias: 0.3 })])).toBe('focus');
  });
  it('defaults to HDR without metadata', () => {
    expect(suggestMode([{ ...frame(), metadata: null }, { ...frame(), metadata: null }])).toBe('hdr');
  });
});

describe('seriesIssues', () => {
  it('accepts frames within 5 s, using sub-seconds', () => {
    expect(seriesIssues([frame({ captureDate: '2026-10-24T12:00:00+02:00' }), frame({ captureDate: '2026-10-24T12:00:04+02:00' })])).toEqual([]);
  });
  it('warns about gaps between neighbours (order independent)', () => {
    const f = [frame({ captureDate: '2026-10-24T12:00:10+02:00' }), frame({ captureDate: '2026-10-24T12:00:00+02:00' }), frame({ captureDate: '2026-10-24T12:00:04+02:00' })];
    expect(seriesIssues(f)).toEqual(['time']);
    expect(seriesIssues([frame({ captureDate: '2026-10-24T12:00:00+02:00' }), frame({ captureDate: '2026-10-24T12:00:05+02:00', subSecond: 0.9 })])).toEqual(['time']);
  });
  it('warns about a different focal length or size', () => {
    expect(seriesIssues([frame(), frame({ focalLength: 85 })])).toEqual(['lens']);
    expect(seriesIssues([frame(), frame({}, 4000)])).toEqual(['size']);
  });
});

describe('bracketNeighbours', () => {
  const p = (id: string, s: string, bias: number | undefined) => ({ id, ...frame({ captureDate: `2026-10-24T12:00:${s}+02:00`, exposureBias: bias }) });
  it('finds the frames of a bracket around the current photo', () => {
    const all = [p('a', '00', -2), p('b', '01', 0), p('c', '02', 2), p('x', '40', 0)];
    expect(bracketNeighbours(all[1], all).map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
  it('stays quiet for equal bias and for rows without bias', () => {
    expect(bracketNeighbours(p('a', '00', 0), [p('a', '00', 0), p('b', '01', 0)])).toEqual([]);
    expect(bracketNeighbours(p('a', '00', undefined), [p('a', '00', undefined), p('b', '01', 2)])).toEqual([]);
  });
});

describe('mergeBlock', () => {
  it('refuses merge results and non-RAW frames for HDR only', () => {
    expect(mergeBlock([frame(), { ...frame(), mergeMode: 'hdr' }], 'focus')).toBe('merged');
    expect(mergeBlock([frame(), { ...frame(), raw: false }], 'hdr')).toBe('needsRaw');
    expect(mergeBlock([frame(), { ...frame(), raw: false }], 'focus')).toBeNull();
    expect(mergeBlock([{ ...frame(), raw: true }, frame()], 'hdr')).toBeNull();
  });
  it('does not count the merge result as a member of its own bracket', () => {
    const p = (id: string, s: string, bias: number, mergeMode?: 'hdr') => ({ id, mergeMode, ...frame({ captureDate: `2026-10-24T12:00:${s}+02:00`, exposureBias: bias }) });
    const all = [p('a', '00', -2), p('b', '01', 2), p('m', '01', 0, 'hdr')];
    expect(bracketNeighbours(all[0], all).map((x) => x.id)).toEqual(['a', 'b']);
  });
});
