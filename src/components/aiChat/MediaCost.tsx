// What a planned reel or picture costs, said in the plan before the yes. It
// comes from the team's own prices (the same the AI Studio shows): a video is
// the price of one second times its seconds, plus the writing of the post.
// Nothing is shown while the prices are not known, or for a team with no limit.
import React from 'react';
import { useCredits } from '@/hooks/useCredits';
import { mediaCostWords } from '@/lib/aiChat/media';
import { cn } from '@/lib/utils';
import type { MediaFormat } from '../../../api/_social/shared/autopilot';

export const MediaCost: React.FC<{ kind: MediaFormat; seconds: number; className?: string }> = ({ kind, seconds, className }) => {
  const { credits } = useCredits();
  const words = mediaCostWords(credits, kind, seconds);
  return words ? <span className={cn('block text-xs font-medium text-foreground', className)}>{words}</span> : null;
};

export default MediaCost;
