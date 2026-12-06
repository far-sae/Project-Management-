import { OUT_OF_CREDITS_MESSAGE } from '../../api/_credits/shared/actions';

/**
 * A paid action refused because the team is out of credits: the screen says
 * the one plain sentence (OUT_OF_CREDITS_MESSAGE), and the owner and admins
 * are offered a way to top up. Everybody else reads the sentence only.
 */

/** Where credits are bought: the plan in Settings. */
export const TOP_UP_PATH = '/settings?tab=subscription';

// Told by the side menu, which knows whether the person is the owner or an admin of the team.
let mayTopUp = false;

export function setCanTopUp(value: boolean): void {
  mayTopUp = value;
}

export const canTopUp = (): boolean => mayTopUp;

/** True for the out-of-credits sentence, however it arrived. */
export const isOutOfCredits = (text: unknown): boolean => typeof text === 'string' && text.trim() === OUT_OF_CREDITS_MESSAGE;

/** Opens the plan in Settings, inside the app (no reload). */
export function goToTopUp(): void {
  window.history.pushState({}, '', TOP_UP_PATH);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** A pop-up's options for the sentence: a Top up button for the owner and admins, unless the screen chose a button itself. */
export function withTopUp(options: unknown): unknown {
  if (!mayTopUp) return options;
  const given = options && typeof options === 'object' ? (options as Record<string, unknown>) : undefined;
  if (given?.action) return options;
  return { ...(given ?? {}), action: { label: 'Top up', onClick: goToTopUp } };
}
