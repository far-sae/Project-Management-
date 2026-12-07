import type { PresenceStatusPreference } from '@/hooks/usePresenceStatusPreference';
import type { PresenceAvailability } from '@/hooks/usePresence';

/**
 * How your status choice is shown to others in live presence.
 * 'hidden' = "Appear offline": you are not tracked at all (untrack).
 */
export function buildAvailability(
  presencePreference: PresenceStatusPreference,
): PresenceAvailability | 'hidden' {
  if (presencePreference === 'appear_offline') return 'hidden';
  if (presencePreference === 'dnd') return 'dnd';
  if (presencePreference === 'holiday') return 'holiday';
  return 'online';
}
