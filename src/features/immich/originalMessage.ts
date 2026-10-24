import { cameraErrorMessage } from '@/features/camera/errors';
import { NotOnCardError } from '@/features/camera/originals';
import de from '@/i18n/de';
import { OriginalError } from './offload';

/** German reason (and what to do) for a failed `ensureOriginal`. */
export function originalErrorMessage(e: unknown): string {
  if (!(e instanceof OriginalError)) return de.original.generic;
  switch (e.code) {
    case 'notFound': return de.original.generic;
    case 'unavailable': return de.original.unavailable;
    case 'immichFailed': return de.original.immichFailed;
    case 'checksum': return de.original.checksum;
    case 'cameraFailed': return e.reason instanceof NotOnCardError ? de.original.notOnCard : `${de.original.cameraOnly} ${cameraErrorMessage(e.reason)}`;
  }
}
