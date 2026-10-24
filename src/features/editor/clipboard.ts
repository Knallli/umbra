import { create } from 'zustand';
import type { EditClip } from './sync';

/** In-memory copied edit (not persisted): set in the editor, pasted from the library selection. */
export const useEditClipboard = create<{ clip: EditClip | null }>(() => ({ clip: null }));
