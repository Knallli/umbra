import { dayKey } from './repo';

jest.mock('@/lib/db', () => ({}));
jest.mock('@/lib/fs', () => ({}));

it('dayKey uses the camera-local date, falling back to created_at', () => {
  expect(dayKey('2026-10-23T23:30:00+02:00', '2026-10-24T00:00:00Z')).toBe('2026-10-23');
  const d = new Date('2026-03-05T12:00:00Z');
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  expect(dayKey(null, d.toISOString())).toBe(local);
});
