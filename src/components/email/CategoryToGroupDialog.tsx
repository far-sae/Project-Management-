// Email, Groups: put a whole category of prospects in a group, in one go.
//
// A category is how a batch from Find leads is kept together. A group is who a
// bulk email is written to. This window joins the two: choose a category, and
// every prospect that carries it is put in the group. Only the Email page's
// prospects: the CRM's leads are not touched (migration 235).
import React, { useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { publicMessage } from '@/lib/publicError';
import { leadCategoryCounts, putCategoryInGroup, type LeadCategory } from '@/services/supabase/crmHub/contacts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string;
  workspaceId: string | null;
  group: { id: string; name: string } | null;
  /** Called after prospects were moved, so the list can count its groups again. */
  onDone: () => void;
}

const prospects = (count: number): string => `${count} ${count === 1 ? 'prospect' : 'prospects'}`;

export const CategoryToGroupDialog: React.FC<Props> = ({ open, onOpenChange, organizationId, workspaceId, group, onDone }) => {
  const id = useId();
  const [categories, setCategories] = useState<LeadCategory[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setCategories(null);
    setChosen('');
    leadCategoryCounts(organizationId, workspaceId, 'prospects')
      .then((found) => { if (alive) setCategories(found); })
      .catch(() => {
        if (!alive) return;
        setCategories([]);
        toast.error('The categories could not be loaded. Please try again.');
      });
    return () => { alive = false; };
  }, [open, organizationId, workspaceId]);

  const picked = categories?.find((c) => c.name === chosen) ?? null;

  const add = async () => {
    if (!picked || !group) return;
    setBusy(true);
    try {
      const moved = await putCategoryInGroup(organizationId, workspaceId, picked.spellings, group.id, 'prospects');
      toast.success(`${prospects(moved)} of “${picked.name}” ${moved === 1 ? 'is' : 'are'} now in “${group.name}”.`);
      onDone();
      onOpenChange(false);
    } catch (error) {
      toast.error(publicMessage(error, 'The prospects could not be put in the group. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onOpenChange(false); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a category of prospects to “{group?.name ?? ''}”</DialogTitle>
          <DialogDescription>
            Every prospect of the category is put in this group, ready for a bulk email. A prospect is in one group at a time, so it leaves the group it was in.
          </DialogDescription>
        </DialogHeader>
        {categories === null ? (
          <div className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading categories" /></div>
        ) : categories.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No prospect has a category yet. Give them one when you add people from Find leads.
          </p>
        ) : (
          <fieldset className="max-h-72 space-y-1 overflow-y-auto" disabled={busy}>
            <legend className="sr-only">Category</legend>
            {categories.map((category) => (
              <label key={category.name} htmlFor={`${id}-${category.name}`} className="flex cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary">
                <input
                  id={`${id}-${category.name}`} type="radio" name={`${id}-category`} className="h-4 w-4 accent-primary"
                  checked={chosen === category.name} onChange={() => setChosen(category.name)}
                />
                <span className="min-w-0 flex-1 truncate font-medium text-foreground">{category.name}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{prospects(category.count)}</span>
              </label>
            ))}
          </fieldset>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={() => void add()} disabled={busy || !picked}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}Add to the group
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default CategoryToGroupDialog;
