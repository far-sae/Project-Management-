import React from 'react';
import { StatusPill } from '@/components/common/StatusPill';
import { progressLabel, statusTone } from '@/lib/signroom/agreementFormat';
import type { AgreementSummary, Participant } from '../../../../api/_signroom/shared/types';

/** Where an agreement stands: Draft, Awaiting signatures, Finalising, Completed, Declined, Cancelled or Expired. */
export const AgreementStatusPill: React.FC<{ status: AgreementSummary['status']; className?: string }> = ({ status, className }) => (
  <StatusPill tone={statusTone(status)} pulse={status === 'Finalising'} className={className}>{status}</StatusPill>
);

/** How far one recipient is, or that they only receive a copy at the end. */
export const RecipientPill: React.FC<{ participant: Pick<Participant, 'role' | 'progress'>; label?: string }> = ({ participant, label }) => (
  <StatusPill tone={participant.role === 'copy' ? 'muted' : statusTone(participant.progress)}>
    {label ?? progressLabel(participant)}
  </StatusPill>
);

/** "No signature": the agreement was set to be sent to read, so nobody signs it. */
export const NoSignatureNote: React.FC<{ agreement: Pick<AgreementSummary, 'needsSignature'> }> = ({ agreement }) => (
  agreement.needsSignature === false ? <span className="text-xs text-muted-foreground">No signature</span> : null
);

/** "In Trash" or "Archived", when the agreement has been put away. */
export const PutAwayNote: React.FC<{ agreement: Pick<AgreementSummary, 'trashedAt' | 'archivedAt'> }> = ({ agreement }) => (
  agreement.trashedAt
    ? <span className="text-xs text-muted-foreground">In Trash</span>
    : agreement.archivedAt
      ? <span className="text-xs text-muted-foreground">Archived</span>
      : null
);
