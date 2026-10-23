import { create } from 'zustand';

/** UI re-queries when `version` changes; every repo mutation bumps it. */
export const useLibrary = create<{ version: number }>(() => ({ version: 0 }));
export const bumpLibrary = () => useLibrary.setState((s) => ({ version: s.version + 1 }));
