import { isVoiceError } from './audio';
import { getErrorMessage } from './errors';

/** User-facing message for voice failures: VoiceError messages are already Spanish and safe. */
export function getVoiceErrorMessage(error: unknown, fallback: string): string {
  return isVoiceError(error) ? error.message : getErrorMessage(error, { fallback });
}
