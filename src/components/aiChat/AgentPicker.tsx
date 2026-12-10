// "Agent: Auto ▾": the person picks one agent, or leaves it on Auto and the
// page picks the right one(s) for each message. Only the agents the person
// has are listed; with one agent there is no Auto.
import React, { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { agentOf, type AgentId } from '../../../api/_automation/shared/aiChat';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { AgentAvatar, iconOf } from './AgentAvatar';

export type Picked = 'auto' | AgentId;

export const AgentPicker: React.FC<{ value: Picked; agents: AgentId[]; onChange: (v: Picked) => void; disabled?: boolean }> = ({ value, agents, onChange, disabled }) => {
  const [open, setOpen] = useState(false);
  const label = value === 'auto' ? 'Auto' : agentOf(value).name;
  const Icon = iconOf(value);
  const choose = (v: Picked) => {
    onChange(v);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`Agent: ${label}. Choose an agent`}
          className="inline-flex items-center gap-1.5 rounded-full bg-foreground/[0.06] px-3 py-1.5 text-xs font-medium text-foreground transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] disabled:opacity-60 [@media(hover:hover)]:hover:bg-foreground/[0.1]"
        >
          <Icon className="h-3.5 w-3.5" aria-hidden style={value === 'auto' ? undefined : { color: agentOf(value).color }} />
          Agent: {label}
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
        </button>
      </PopoverTrigger>
      {/* As tall as the room there is above or below the button, and no taller: the rest is reached by
          scrolling inside it, so the last agents are never off the screen. */}
      <PopoverContent
        align="start"
        collisionPadding={12}
        data-agent-list
        className="max-h-[var(--radix-popover-content-available-height)] w-72 overflow-y-auto overscroll-contain rounded-2xl border-0 p-1.5 shadow-xl"
      >
        <ul role="listbox" aria-label="Agents">
          {agents.length > 1 && (
          <li>
            <button type="button" role="option" aria-selected={value === 'auto'} onClick={() => choose('auto')} className={cn('flex w-full items-start gap-2 rounded-xl p-2 text-left transition-colors duration-150 hover:bg-foreground/[0.06]')}>
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-background" aria-hidden>
                {React.createElement(iconOf('auto'), { className: 'h-3.5 w-3.5' })}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">Auto</span>
                <span className="block text-xs text-muted-foreground">Picks the right agent for each message.</span>
              </span>
              {value === 'auto' && <Check className="h-4 w-4 shrink-0" aria-hidden />}
            </button>
          </li>
          )}
          {agents.map((id) => {
            const def = agentOf(id);
            return (
              <li key={id}>
                <button type="button" role="option" aria-selected={value === id} onClick={() => choose(id)} className="flex w-full items-start gap-2 rounded-xl p-2 text-left transition-colors duration-150 hover:bg-foreground/[0.06]">
                  <AgentAvatar agent={id} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{def.name}</span>
                    <span className="block text-xs text-muted-foreground">{def.line}</span>
                  </span>
                  {value === id && <Check className="h-4 w-4 shrink-0" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
};
