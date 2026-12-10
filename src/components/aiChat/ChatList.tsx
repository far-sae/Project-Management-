// The person's past chats, newest first: a new chat, and each chat can be
// renamed or deleted. Only the person ever sees them.
import React, { useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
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
};

export const ChatList: React.FC<Props> = ({ chats, activeId, onPick, onNew, onRename, onDelete, saving }) => {
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [deleting, setDeleting] = useState<AiChat | null>(null);

  const save = () => {
    if (!editing) return;
    onRename(editing.id, editing.title);
    setEditing(null);
  };

  return (
    <nav aria-label="Your chats" className="flex h-full flex-col gap-3 p-3">
      <Button
        type="button"
        variant="ghost"
        className="justify-start gap-2 rounded-xl bg-foreground/[0.06] transition-[background-color,transform] duration-150 ease-out hover:bg-foreground/[0.1] active:scale-[0.98]"
        onClick={onNew}
      >
        <Plus className="h-4 w-4" aria-hidden />
        New chat
      </Button>
      {chats.length > 0 && <p className="px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Recent</p>}
      {!saving && <p className="px-1 text-xs text-muted-foreground">Chats cannot be saved just now.</p>}
      <ul className="flex-1 space-y-0.5 overflow-y-auto">
        {chats.map((c) => (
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
              <div className={cn('flex items-center gap-1 rounded-xl pr-1 transition-colors duration-150', c.id === activeId ? 'bg-foreground/[0.08]' : '[@media(hover:hover)]:hover:bg-foreground/[0.05]')}>
                <button type="button" onClick={() => onPick(c.id)} aria-current={c.id === activeId ? 'page' : undefined} className={cn('flex min-w-0 flex-1 items-center px-2.5 py-2 text-left text-sm', c.id === activeId ? 'font-medium text-foreground' : 'text-foreground/85')}>
                  <span className="truncate">{c.title}</span>
                </button>
                <span className="flex shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Rename “${c.title}”`} onClick={() => setEditing({ id: c.id, title: c.title })}><Pencil className="h-3.5 w-3.5" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Delete “${c.title}”`} onClick={() => setDeleting(c)}><Trash2 className="h-3.5 w-3.5" /></Button>
                </span>
              </div>
            )}
          </li>
        ))}
        {chats.length === 0 && saving && <li className="px-2 py-1 text-xs text-muted-foreground">No chats yet.</li>}
      </ul>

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
