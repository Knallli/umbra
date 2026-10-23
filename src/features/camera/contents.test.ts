import { CameraBusyError, listContents, parseContentsPage } from './contents';
import { contentsPageBytes, datesBytes, type FixtureContent } from './ptp.fixtures';

jest.mock('camera-link', () => ({ transaction: jest.fn() }));

const reply = (code: number, data = new Uint8Array()) => ({ code, params: [], data });
const shot = (id: number, created = id * 1000): FixtureContent => ({
  contentId: id,
  createdUtc: created,
  files: [{ fileId: 1, path: `A:/DCIM/100MSDCF/DSC${String(id).padStart(5, '0')}.JPG`, format: 0x3801, size: 10 }],
});
const page = (from: number, n: number) => contentsPageBytes(Array.from({ length: n }, (_, i) => shot(from + i)));

describe('parseContentsPage', () => {
  it('parses a RAW+JPEG content with optional param blocks', () => {
    const [c] = parseContentsPage(
      contentsPageBytes([
        {
          contentId: 7, createdUtc: 2 ** 32 + 5, modifiedUtc: 1_700_000_000_000,
          files: [
            { fileId: 1, path: 'A:/DCIM/100MSDCF/DSC00001.JPG', format: 0x3801, size: 5_000_000, image: true },
            { fileId: 2, path: 'A:/DCIM/100MSDCF/DSC00001.ARW', format: 0xb101, size: 26_000_000, image: true, video: true, audio: true },
          ],
        },
      ]),
    );
    expect(c).toMatchObject({ type: 1, contentId: 7, createdUtc: 2 ** 32 + 5, modifiedUtc: 1_700_000_000_000 });
    expect(c.files).toEqual([
      { fileId: 1, path: 'A:/DCIM/100MSDCF/DSC00001.JPG', format: 0x3801, size: 5_000_000 },
      { fileId: 2, path: 'A:/DCIM/100MSDCF/DSC00001.ARW', format: 0xb101, size: 26_000_000 },
    ]);
  });
});

describe('listContents', () => {
  it('maps files to name/folder/kind/modified and skips movies and unknown kinds', async () => {
    const bytes = contentsPageBytes([
      { contentId: 1, createdUtc: 10, modifiedUtc: 99, files: [
        { fileId: 1, path: 'A:/DCIM/100MSDCF/DSC00001.JPG', format: 0x3801, size: 3 },
        { fileId: 2, path: 'A:/DCIM/100MSDCF/DSC00001.ARW', format: 0xb101, size: 4 },
        { fileId: 3, path: 'A:/DCIM/100MSDCF/DSC00001.XML', format: 0xba82, size: 1 },
      ] },
      { type: 4, contentId: 2, createdUtc: 11, files: [{ fileId: 1, path: 'A:/PRIVATE/M4ROOT/C0001.MP4', format: 0xb982, size: 9 }] },
    ]);
    const tx = jest.fn().mockResolvedValueOnce(reply(0x2001, datesBytes(2))).mockResolvedValueOnce(reply(0x2001, bytes));
    const out = await listContents(tx);
    expect(out).toHaveLength(1);
    expect(out[0].files.map((f) => [f.name, f.folder, f.kind, f.modified])).toEqual([
      ['DSC00001.JPG', '100MSDCF', 'jpeg', 99],
      ['DSC00001.ARW', '100MSDCF', 'raw', 99],
    ]);
  });

  it.each([0x201d, 0x2013])('returns [] without 0x923C on %s (no card)', async (code) => {
    const tx = jest.fn().mockResolvedValue(reply(code));
    expect(await listContents(tx)).toEqual([]);
    expect(tx).toHaveBeenCalledTimes(1);
  });

  it('never sends 0x923C when the card has no shots', async () => {
    const tx = jest.fn().mockResolvedValue(reply(0x2001, datesBytes(0)));
    expect(await listContents(tx)).toEqual([]);
    expect(tx.mock.calls.map((c) => c[0])).toEqual([0x923b]);
  });

  it.each([0x2005, 0x2019])('throws CameraBusyError on %s', async (code) => {
    await expect(listContents(jest.fn().mockResolvedValue(reply(code)))).rejects.toBeInstanceOf(CameraBusyError);
    const tx = jest.fn().mockResolvedValueOnce(reply(0x2001, datesBytes(1))).mockResolvedValueOnce(reply(code));
    await expect(listContents(tx)).rejects.toBeInstanceOf(CameraBusyError);
  });

  it('sends exact 0x923C params and pages by the last createdUtc', async () => {
    const tx = jest.fn()
      .mockResolvedValueOnce(reply(0x2001, datesBytes(150)))
      .mockResolvedValueOnce(reply(0x2001, page(1, 100)))
      .mockResolvedValueOnce(reply(0x2001, page(100, 51))); // contentId 100 overlaps and is deduped
    const out = await listContents(tx);
    expect(tx.mock.calls).toEqual([[0x923b, [1]], [0x923c, [0, 0, 100, 1, 0]], [0x923c, [100_000, 0, 100, 1, 0]]]);
    expect(out).toHaveLength(150);
  });

  it('splits a cursor above 2^32 into lo/hi', async () => {
    const big = 2 ** 32 * 3 + 7;
    const first = contentsPageBytes(Array.from({ length: 100 }, (_, i) => shot(i + 1, i === 99 ? big : i + 1)));
    const tx = jest.fn()
      .mockResolvedValueOnce(reply(0x2001, datesBytes(1)))
      .mockResolvedValueOnce(reply(0x2001, first))
      .mockResolvedValueOnce(reply(0x2001, page(500, 0)));
    await listContents(tx);
    expect(tx.mock.calls[2]).toEqual([0x923c, [7, 3, 100, 1, 0]]);
  });

  it('throws when the cursor does not advance', async () => {
    const stuck = contentsPageBytes(Array.from({ length: 100 }, (_, i) => shot(i + 1, 0)));
    const tx = jest.fn().mockResolvedValueOnce(reply(0x2001, datesBytes(1))).mockResolvedValueOnce(reply(0x2001, stuck));
    await expect(listContents(tx)).rejects.toThrow(/cursor/);
  });
});
