// The person's past chats: a button to start a new one, then the chats under
// the day they were last used (Today, Yesterday, Last 7 days, Earlier), newest
// first. Each can be renamed or deleted, and the whole list can be hidden.
// Only the person ever sees them.
import React, { useId, useMemo, useState } from 'react';
import { Check, MessagesSquare, PanelLeftClose, Pencil, SquarePen, Trash2, X } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { AiChat } from '@/services/aiChat';

type Props = {
  chats: AiChat[];
  activeId: string | null;
  onPick: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  /** False when chats cannot be kept just now: the list says so. */
  saving: boolean;
  /** Hides the whole list. Left out where the page has no way to bring it back. */
  onHide?: () => void;
  /** The moment "today" is counted from. The clock, unless a test says otherwise. */
  now?: Date;
};

const DAY = 86_400_000;

/** The chats under the day they were last used, in the order they came (newest first). A day with no chat is left out. */
export function groupChats(chats: AiChat[], now: Date): Array<{ label: string; chats: AiChat[] }> {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups = [
    { label: 'Today', from: today },
    { label: 'Yesterday', from: today - DAY },
    { label: 'Last 7 days', from: today - 7 * DAY },
    { label: 'Earlier', from: -Infinity },
  ].map((g) => ({ ...g, chats: [] as AiChat[] }));
  for (const chat of chats) {
    const used = chat.updatedAt.getTime();
    (groups.find((g) => used >= g.from) ?? groups[groups.length - 1]).chats.push(chat);
  }
  return groups.filter((g) => g.chats.length > 0).map(({ label, chats: list }) => ({ label, chats: list }));
}

export const ChatList: React.FC<Props> = ({ chats, activeId, onPick, onNew, onRename, onDelete, saving, onHide, now }) => {
  const id = useId();
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [deleting, setDeleting] = useState<AiChat | null>(null);
  const groups = useMemo(() => groupChats(chats, now ?? new Date()), [chats, now]);

  const save = () => {
    if (!editing) return;
    onRename(editing.id, editing.title);
    setEditing(null);
  };

  return (
    <nav aria-label="Your chats" className="flex h-full flex-col gap-3 p-3">
      <div className="flex min-h-8 items-center justify-between pl-2">
        <p className="text-sm font-semibold text-foreground">Chats</p>
        {onHide && (
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.96]" aria-label="Hide your chats" title="Hide your chats" onClick={onHide}>
            <PanelLeftClose className="h-4 w-4" />
          </Button>
        )}
      </div>

      <Button
        type="button"
        variant="ghost"
        className="h-10 justify-start gap-2.5 rounded-xl bg-primary/10 px-3 text-primary transition-[background-color,transform] duration-150 ease-out hover:bg-primary/[0.17] hover:text-primary active:scale-[0.98]"
        onClick={onNew}
      >
        <SquarePen className="h-4 w-4" aria-hidden />
        New chat
      </Button>
      {!saving && <p className="px-2 text-xs text-muted-foreground">Chats cannot be saved just now.</p>}

      <div className="-mx-1 flex-1 space-y-4 overflow-y-auto px-1 pb-2">
        {groups.map((group, g) => {
          const headingId = `${id}-${g}`;
          return (
            <section key={group.label}>
              <h3 id={headingId} className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{group.label}</h3>
              <ul aria-labelledby={headingId} className="space-y-0.5">
                {group.chats.map((c) => (
                  <li key={c.id} className="group">
                    {editing?.id === c.id ? (
                      <form
                        className="flex items-center gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          save();
                        }}
                      >
                        <Input autoFocus aria-label="Chat name" value={editing.title} maxLength={200} onChange={(e) => setEditing({ id: c.id, title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') setEditing(null); }} className="h-8 text-sm" />
                        <Button type="submit" size="icon" variant="ghost" className="h-8 w-8" aria-label="Save name"><Check className="h-4 w-4" /></Button>
                        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Cancel" onClick={() => setEditing(null)}><X className="h-4 w-4" /></Button>
                      </form>
                    ) : (
                      <div
                        className={cn(
                          'relative flex items-center gap-1 rounded-xl pr-1 transition-colors duration-150',
                          // The open chat: a soft fill, and a short bar of the brand's colour at its side.
                          c.id === activeId
                            ? 'bg-foreground/[0.08] before:absolute before:left-0 before:top-1/2 before:h-4 before:w-[3px] before:-translate-y-1/2 before:rounded-full before:bg-primary'
                            : '[@media(hover:hover)]:hover:bg-foreground/[0.05]',
                        )}
                      >
                        <button type="button" onClick={() => onPick(c.id)} aria-current={c.id === activeId ? 'page' : undefined} className={cn('flex min-w-0 flex-1 items-center py-2 pl-3 pr-1 text-left text-sm', c.id === activeId ? 'font-medium text-foreground' : 'text-foreground/85')}>
                          <span className="truncate">{c.title}</span>
                        </button>
                        <span className="flex shrink-0 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100">
                          <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Rename “${c.title}”`} onClick={() => setEditing({ id: c.id, title: c.title })}><Pencil className="h-3.5 w-3.5" /></Button>
                          <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Delete “${c.title}”`} onClick={() => setDeleting(c)}><Trash2 className="h-3.5 w-3.5" /></Button>
                        </span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {chats.length === 0 && saving && (
          <div className="flex flex-col items-center gap-1.5 px-3 pt-8 text-center">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-foreground/[0.05] text-muted-foreground" aria-hidden>
              <MessagesSquare className="h-5 w-5" />
            </span>
            <p className="text-sm font-medium text-foreground">No chats yet.</p>
            <p className="text-xs leading-relaxed text-muted-foreground">What you ask is kept here, only for you.</p>
          </div>
        )}
      </div>

      <AlertDialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
            <AlertDialogDescription>“{deleting?.title}” and its messages will be gone. What the agents made stays.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleting) onDelete(deleting.id);
                setDeleting(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </nav>
  );
};
