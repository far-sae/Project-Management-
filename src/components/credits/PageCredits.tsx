import React from 'react';
import { CreditsChip } from './CreditsChip';

/**
 * The team's credits at the top of a page where credits are used (Email, Calls,
 * CRM, Find leads, Social, projects). It goes down straight after something is
 * used. Words only: the side menu's credits lead to the plan.
 */
export const PageCredits: React.FC<{ className?: string }> = ({ className }) => (
  <CreditsChip variant="page" canManage={false} className={className} />
);

export default PageCredits;
