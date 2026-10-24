import { create } from 'zustand';
import type { LibraryItem } from './repo';

/** UI re-queries when `version` changes; every repo mutation bumps it. `items` is the grid order the viewer pages through. */
export const useLibrary = create<{ version: number; items: LibraryItem[] }>(() => ({ version: 0, items: [] }));
export const bumpLibrary = () => useLibrary.setState((s) => ({ version: s.version + 1 }));
