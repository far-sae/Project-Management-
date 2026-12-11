import { publicMessage } from '@/lib/publicError';
import React, { useState } from 'react';
import { Download, Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ErasePersonDialog } from '@/components/crmHub/ErasePersonDialog';
import { exportFileName } from '@/lib/crmPersonData';
import { leadName } from '@/lib/crmFlow';
import { collectPersonData } from '@/services/supabase/crmHub/privacy';
import type { CrmContact } from '@/types/crmHub';
import { usePartOpen } from '@/hooks/usePartOpen';

/**
 * The two things a person can ask of you about their data: a copy of it, and
 * to have it removed. Both for one lead, from the lead's own page.
 */

interface Props {
  contact: CrmContact;
  companyName: string | null;
  /** No longer decides anything: deleting a person everywhere is for whoever may delete (the Delete action on Team, Pages). */
  isOwner?: boolean;
  /** Called after the person is deleted: the page they were on no longer exists. */
  onErased: () => void;
}

/** Hands the browser a file to save. */
function saveFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export const PersonPrivacy: React.FC<Props> = ({ contact, companyName, onErased }) => {
  const partOpen = usePartOpen();
  const mayExport = partOpen('action_export'); // the owner can close Export and download for one person
  const mayDelete = partOpen('action_delete'); // and Delete: without it nobody is deleted everywhere either
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const name = leadName(contact);

  const download = async () => {
    setBusy(true);
    try {
      const data = await collectPersonData(contact, companyName);
      saveFile(exportFileName(name, new Date()), JSON.stringify(data, null, 2));
      toast.success(`A copy of ${name}’s data was saved to your downloads`);
    } catch (err) {
      toast.error(publicMessage(err, 'The copy could not be made. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  // Nothing to offer: no menu.
  if (!mayExport && !mayDelete) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <ShieldCheck aria-hidden />}
            Privacy
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {mayExport && (
            <DropdownMenuItem onSelect={() => void download()}>
              <Download aria-hidden />Download this person’s data
            </DropdownMenuItem>
          )}
          {mayExport && mayDelete && <DropdownMenuSeparator />}
          {mayDelete && (
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirming(true)}>
              <Trash2 aria-hidden />Delete this person everywhere…
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {contact.workspaceId && (
        <ErasePersonDialog
          open={confirming}
          onOpenChange={setConfirming}
          workspaceId={contact.workspaceId}
          contactId={contact.id}
          name={name}
          onErased={onErased}
        />
      )}
    </>
  );
};
