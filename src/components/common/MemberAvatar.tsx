// A person's picture in a list: their photo, or the first letter of their name
// when they have none (or it cannot be loaded).
import React, { useState } from 'react';
import { cn } from '@/lib/utils';

export const MemberAvatar: React.FC<{ name: string; photoURL?: string | null; className?: string }> = ({ name, photoURL, className }) => {
  const [broken, setBroken] = useState(false);
  const size = cn('h-8 w-8 shrink-0 rounded-full', className);
  if (photoURL && !broken) {
    return <img src={photoURL} alt="" className={cn(size, 'object-cover')} onError={() => setBroken(true)} referrerPolicy="no-referrer" />;
  }
  return (
    <div className={cn(size, 'flex items-center justify-center bg-success-soft text-sm font-medium text-success-soft-foreground')} aria-hidden>
      {(name.trim() || '?').charAt(0).toUpperCase()}
    </div>
  );
};

export default MemberAvatar;
