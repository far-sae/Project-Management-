import React from 'react';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';
import { REPLY_LABEL_WORDS, type ReplyLabel } from '../../../api/_automation/shared/replyLabels';

const TONE: Record<ReplyLabel, StatusTone> = {
  interested: 'success',
  question: 'info',
  not_now: 'warning',
  not_interested: 'neutral',
  out_of_office: 'muted',
  unsubscribe: 'danger',
  wrong_person: 'neutral',
  other: 'muted',
};

/**
 * The label of a reply, as a pill. `landed`: the label was made a moment ago,
 * in front of the person, so the pill lands (the shared ai-pop: a short scale
 * and fade, a fade only for somebody who asked for less motion). A label that
 * was there when the list loaded never moves: the inbox is read all day.
 */
export const ReplyLabelPill: React.FC<{ label: ReplyLabel; landed?: boolean; byPerson?: boolean }> = ({ label, landed = false, byPerson = false }) => (
  <StatusPill
    tone={TONE[label]}
    className={landed ? 'ai-pop' : undefined}
    title={byPerson ? 'Label chosen by a person' : 'Label given by the AI'}
  >
    {REPLY_LABEL_WORDS[label]}
  </StatusPill>
);

export default ReplyLabelPill;
