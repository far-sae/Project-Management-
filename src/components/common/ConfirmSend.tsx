// The question before any email leaves the CRM: who it goes to and what it is,
// with "Back" and "Yes, send it". Nothing is sent until the answer is yes.
import React from 'react';
import { Send } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export const ConfirmSend: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "Send this email?" unless given. */
  title?: string;
  /** Who it goes to, in words: "elena@northwind.example" or "Elena Rossi and Tom Okafor". */
  to: string;
  /** What is sent, when it helps: the subject, or the document. */
  what?: string;
  /** The yes button's words: "Yes, send it" unless given. */
  yesLabel?: string;
  /** One more short sentence, when the person must know it before sending. */
  note?: string;
  onYes: () => void;
}> = ({ open, onOpenChange, title = 'Send this email?', to, what, yesLabel = 'Yes, send it', note, onYes }) => (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>
          To <span className="font-medium text-foreground">{to}</span>
          {what ? <>, <span className="font-medium text-foreground">“{what}”</span></> : null}. It cannot be taken back once it is sent.
          {note ? <> {note}</> : null}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Back</AlertDialogCancel>
        <AlertDialogAction onClick={onYes}><Send aria-hidden />{yesLabel}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

export default ConfirmSend;
