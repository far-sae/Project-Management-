// An agent's face: its colour and icon in a circle. While it works, a soft
// ring breathes around it (still for people who asked for less motion).
import React from 'react';
import { BarChart3, FolderKanban, Handshake, Mail, Megaphone, Sparkles, UserCheck, Wallet, type LucideIcon } from 'lucide-react';
import { agentOf, type AgentDef, type AgentId } from '../../../api/_automation/shared/aiChat';
import { cn } from '@/lib/utils';

const ICONS: Record<AgentDef['icon'], LucideIcon> = {
  'folder-kanban': FolderKanban,
  handshake: Handshake,
  mail: Mail,
  megaphone: Megaphone,
  'user-check': UserCheck,
  wallet: Wallet,
  'bar-chart': BarChart3,
};

export const iconOf = (id: AgentId | 'auto'): LucideIcon => (id === 'auto' ? Sparkles : ICONS[agentOf(id).icon]);

type Props = { agent: AgentId; working?: boolean; size?: 'sm' | 'md'; className?: string };

export const AgentAvatar: React.FC<Props> = ({ agent, working = false, size = 'md', className }) => {
  const def = agentOf(agent);
  const Icon = ICONS[def.icon];
  const box = size === 'sm' ? 'h-6 w-6' : 'h-9 w-9';
  return (
    <span className={cn('relative inline-flex shrink-0 items-center justify-center rounded-full text-white', box, className)} style={{ backgroundColor: def.color }} aria-hidden>
      <Icon className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
      {working && (
        <span
          className="pointer-events-none absolute -inset-1 rounded-full border-2 opacity-60 motion-safe:animate-ping motion-reduce:opacity-40"
          style={{ borderColor: def.color, animationDuration: '1.6s' }}
        />
      )}
    </span>
  );
};

/** Three dots that take turns, for "working". Still when motion is reduced. */
export const WorkingDots: React.FC<{ className?: string }> = ({ className }) => (
  <span className={cn('inline-flex items-end gap-0.5', className)} aria-hidden>
    {[0, 1, 2].map((i) => (
      <span key={i} className="h-1 w-1 rounded-full bg-current motion-safe:animate-bounce" style={{ animationDelay: `${i * 150}ms`, animationDuration: '1s' }} />
    ))}
  </span>
);
