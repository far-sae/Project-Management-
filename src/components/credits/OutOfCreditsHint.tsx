import React from 'react';
import { Link } from 'react-router-dom';
import { canTopUp, isOutOfCredits, TOP_UP_PATH } from '@/lib/outOfCredits';

/**
 * Under a message on a screen: when it is the out-of-credits sentence, a
 * "Top up" link for the owner and admins, and for everybody else who to ask.
 * Nothing for any other message.
 */
export const OutOfCreditsHint: React.FC<{ message: string | null | undefined; className?: string }> = ({ message, className }) => {
  if (!isOutOfCredits(message)) return null;
  return canTopUp() ? (
    <Link to={TOP_UP_PATH} className={className ?? 'text-sm font-medium text-primary underline-offset-4 hover:underline'}>Top up</Link>
  ) : (
    <p className={className ?? 'text-sm text-muted-foreground'}>Ask the owner of your team to top up.</p>
  );
};

export default OutOfCreditsHint;
