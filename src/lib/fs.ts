import { Directory, File, Paths } from 'expo-file-system';

export const docDir = (...parts: string[]) => new Directory(Paths.document, ...parts);

export function ensureDir(dir: Directory): Directory {
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/** Never overwrites: DSC1.ARW -> DSC1-1.ARW -> DSC1-2.ARW ... */
export function uniqueFile(dir: Directory, name: string): File {
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let file = new File(dir, name);
  for (let n = 1; file.exists; n++) file = new File(dir, `${base}-${n}${ext}`);
  return file;
}

export function removeFile(uri: string | null | undefined) {
  if (!uri) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // best effort: a leftover derived file is harmless
  }
}
