// The Email page's menu, laid out the way outreach tools lay theirs out:
// "Prospect" is who to write to, "Engage" is writing to them, and the set-up
// comes last. Most entries open a part of this page; some lead to the other
// pages outreach needs (companies, finding leads, calls, follow-ups).
import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight, Ban, Building2, CheckSquare, FileText, Inbox, ListChecks, Mail, Phone, Repeat, Send, Settings, UserSearch, Users, type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export type EmailTabValue =
  | 'prospects' | 'groups' | 'templates' | 'campaigns' | 'sequences' | 'replies'
  | 'accounts' | 'suppression' | 'settings';

export const EMAIL_TABS: EmailTabValue[] = ['prospects', 'groups', 'templates', 'campaigns', 'sequences', 'replies', 'accounts', 'suppression', 'settings'];
export const isEmailTab = (value: unknown): value is EmailTabValue => EMAIL_TABS.includes(value as EmailTabValue);

type Entry =
  | { tab: EmailTabValue; label: string; icon: LucideIcon }
  /** Another page. Shown to the owner and admins only: a member is given pages one by one. */
  | { to: string; label: string; icon: LucideIcon };

export const EMAIL_MENU: Array<{ title: string; items: Entry[] }> = [
  {
    title: 'Prospect',
    items: [
      { tab: 'prospects', label: 'Prospects', icon: Users },
      { tab: 'groups', label: 'Groups', icon: ListChecks },
      { to: '/crm/companies', label: 'Companies', icon: Building2 },
      { to: '/find-leads', label: 'Find leads', icon: UserSearch },
    ],
  },
  {
    title: 'Engage',
    items: [
      { tab: 'sequences', label: 'Sequences', icon: Repeat },
      { tab: 'campaigns', label: 'Campaigns', icon: Send },
      { tab: 'templates', label: 'Templates', icon: FileText },
      { tab: 'replies', label: 'Inbox', icon: Inbox },
      { to: '/calls', label: 'Calls', icon: Phone },
      { to: '/crm/tasks', label: 'Tasks', icon: CheckSquare },
    ],
  },
  {
    title: 'Set-up',
    items: [
      { tab: 'accounts', label: 'Mailboxes', icon: Mail },
      { tab: 'suppression', label: 'Suppression', icon: Ban },
      { tab: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

interface Props {
  active: EmailTabValue;
  onPick: (tab: EmailTabValue) => void;
  /** Whether the entries that lead to other pages are shown. */
  showLinks: boolean;
}

const ITEM = 'inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2.5 text-sm transition-colors md:h-9 lg:flex lg:w-full';
const IDLE = 'text-muted-foreground hover:bg-surface-2 hover:text-foreground';

/** A column beside the page on a wide screen; one row that scrolls sideways on a narrow one. */
export const EmailMenu: React.FC<Props> = ({ active, onPick, showLinks }) => {
  const nav = useRef<HTMLElement>(null);
  // On a narrow screen the menu is one row: the part that is open is brought into sight, or nobody can tell where they are.
  useEffect(() => {
    const current = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (current && typeof current.scrollIntoView === 'function') current.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [active]);

  return (
  <nav ref={nav} aria-label="Email" className="flex gap-1 overflow-x-auto pb-1 lg:block lg:space-y-5 lg:overflow-visible lg:pb-0">
    {EMAIL_MENU.map((group, index) => (
      <div
        key={group.title} role="group" aria-label={group.title}
        className={cn('flex shrink-0 items-center gap-1 lg:block lg:space-y-0.5', index > 0 && 'ml-1 border-l border-border pl-2 lg:ml-0 lg:border-0 lg:pl-0')}
      >
        <p aria-hidden className="hidden px-2.5 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground lg:block">{group.title}</p>
        {group.items.map((item) => {
          const Icon = item.icon;
          if ('to' in item) {
            if (!showLinks) return null;
            return (
              <Link key={item.to} to={item.to} className={cn(ITEM, IDLE)}>
                <Icon className="h-4 w-4 shrink-0" aria-hidden />
                <span>{item.label}</span>
                <ArrowUpRight className="ml-auto hidden h-3.5 w-3.5 shrink-0 opacity-60 lg:block" aria-hidden />
              </Link>
            );
          }
          const current = item.tab === active;
          return (
            <button
              key={item.tab} type="button" onClick={() => onPick(item.tab)} aria-current={current ? 'page' : undefined}
              className={cn(ITEM, current ? 'bg-surface-2 font-medium text-foreground' : IDLE)}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    ))}
  </nav>
  );
};

export default EmailMenu;
