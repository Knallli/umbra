import manifest from '../../../modules/image-engine/models.json';

describe('models.json', () => {
  it('lists unique models with pinned, checksummed Hugging Face files', () => {
    const ids = manifest.models.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['sam2.1-tiny', 'depth-anything-v2-small']));
    for (const m of manifest.models) {
      expect(m.license).toBeTruthy();
      expect(m.version).toBeTruthy();
      const paths = m.files.map((f) => f.path);
      expect(new Set(paths).size).toBe(paths.length);
      for (const f of m.files) {
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(f.bytes).toBeGreaterThan(0);
        expect(f.path).not.toContain('..');
        const u = new URL(f.url);
        expect(u.protocol).toBe('https:');
        expect(u.hostname).toBe('huggingface.co');
        expect(u.pathname).toMatch(/\/resolve\/[0-9a-f]{40}\//); // pinned commit, not a moving branch
        expect(u.pathname.endsWith(f.path)).toBe(true);
      }
      for (const p of m.packages) {
        expect(paths).toEqual(expect.arrayContaining([`${p}/Manifest.json`, `${p}/Data/com.apple.CoreML/model.mlmodel`, `${p}/Data/com.apple.CoreML/weights/weight.bin`]));
      }
      expect(paths.every((p) => m.packages.some((k) => p.startsWith(`${k}/`)))).toBe(true);
    }
  });
});
