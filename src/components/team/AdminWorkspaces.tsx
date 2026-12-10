import React, { useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

interface AdminWorkspacesProps {
  /** The Org admin's name, for the words. */
  name: string;
  /** Every workspace of the team. */
  workspaces: Array<{ workspaceId: string; name: string }>;
  /** The workspace the owner put them in (the Workspace column), or null. It is theirs already. */
  home: string | null;
  /** The workspaces they made or were given besides that one. */
  given: string[];
  /** Keeps the choice: every workspace in the list is given, every other one is taken. */
  onSave: (workspaceIds: string[]) => Promise<void>;
}

/** "Studio", "Studio and Shop", "Studio, Shop and Agency". */
const listed = (names: string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * The workspaces of one Org admin, on their row of the Team page, for the
 * owner. An Org admin opens the workspace they were put in, the ones they made
 * and the ones the owner gives them here. A workspace the owner makes is not
 * theirs until it is ticked here.
 */
export const AdminWorkspaces: React.FC<AdminWorkspacesProps> = ({ name, workspaces, home, given, onSave }) => {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [ticked, setTicked] = useState<string[]>(given);
  const [saving, setSaving] = useState(false);

  // The window opens on what is true now.
  useEffect(() => {
    if (open) setTicked(given);
    // Only when it opens: what the person ticks since is theirs to change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const theirs = workspaces.filter((w) => w.workspaceId === home || given.includes(w.workspaceId));
  const flip = (workspaceId: string) =>
    setTicked((now) => (now.includes(workspaceId) ? now.filter((w) => w !== workspaceId) : [...now, workspaceId]));

  const save = async () => {
    setSaving(true);
    try {
      // Their own workspace is not a given one: it stays where the Workspace column put it.
      await onSave(workspaces.map((w) => w.workspaceId).filter((w) => w !== home && ticked.includes(w)));
      setOpen(false);
    } catch {
      /* said by the page; the window stays open */
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-1 flex max-w-44 flex-col items-start gap-1">
      <p className="text-xs text-muted-foreground">
        {theirs.length === 0 ? 'Opens no workspace yet.' : `Opens ${listed(theirs.map((w) => w.name))}.`}
      </p>
      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setOpen(true)} aria-label={`Workspaces for ${name}`}>
        Workspaces
      </Button>

      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <DialogHeader>
              <DialogTitle>Workspaces for {name}</DialogTitle>
              <DialogDescription>
                {name} is an Org admin: they run every workspace that is ticked, and see nothing of the others. A workspace they make
                themself is ticked for them. A workspace you make is not theirs until you tick it here.
              </DialogDescription>
            </DialogHeader>
            {workspaces.length === 0 ? (
              <p className="text-sm text-muted-foreground">There is no workspace yet.</p>
            ) : (
              <ul className="grid gap-1.5">
                {workspaces.map((w) => {
                  const own = w.workspaceId === home;
                  const boxId = `${id}-${w.workspaceId}`;
                  return (
                    <li key={w.workspaceId} className="flex items-start gap-2.5 rounded-md border border-border px-3 py-2">
                      <input
                        id={boxId}
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                        checked={own || ticked.includes(w.workspaceId)}
                        disabled={own || saving}
                        onChange={() => flip(w.workspaceId)}
                      />
                      <label htmlFor={boxId} className="min-w-0 text-sm text-foreground">
                        {w.name}
                        {own && <span className="block text-xs text-muted-foreground">Their own workspace. Change it in the Workspace column.</span>}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminWorkspaces;
