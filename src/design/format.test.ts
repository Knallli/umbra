import { formatDayHeading, formatSigned, spokenSigned } from './format';

describe('format', () => {
  it('formats day headings in German', () => {
    expect(formatDayHeading('2026-10-23')).toBe('Fr., 23. Okt. 2026');
  });
  it('formats signed values with comma, minus sign and no negative zero', () => {
    expect(formatSigned(0.3, 2)).toBe('+0,30');
    expect(formatSigned(-12)).toBe('−12');
    expect(formatSigned(0)).toBe('0');
    expect(formatSigned(-0.2)).toBe('0');
  });
  it('speaks signed values', () => {
    expect(spokenSigned(0.3, 1)).toBe('plus 0,3');
    expect(spokenSigned(-5)).toBe('minus 5');
  });
});
