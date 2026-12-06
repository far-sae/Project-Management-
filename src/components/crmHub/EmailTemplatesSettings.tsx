// CRM settings → Email templates: the words the CRM's emails can start from, one list per
// kind (invoice, receipt, agreement, email to a lead, meeting invite), for this workspace.
import React, { useEffect, useId, useState } from 'react';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { publicMessage } from '@/lib/publicError';
import { TEMPLATE_FIELDS, TEMPLATE_KINDS, kindLabel, type EmailTemplateKind } from '@/lib/crmEmailTemplates';
import {
  createEmailTemplate, deleteEmailTemplate, listEmailTemplates, updateEmailTemplate, type CrmEmailTemplate,
} from '@/services/supabase/crmHub/emailTemplates';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type Editing = { kind: EmailTemplateKind; template: CrmEmailTemplate | null };

export const EmailTemplatesSettings: React.FC = () => {
  const { selected } = useSelectedWorkspace();
  const workspaceId = selected?.workspaceId ?? null;
  const [list, setList] = useState<CrmEmailTemplate[] | null>(null);
  const [problem, setProblem] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<CrmEmailTemplate | null>(null);

  useEffect(() => {
    if (!workspaceId) { setList([]); return; }
    let alive = true;
    setList(null);
    setProblem('');
    listEmailTemplates(workspaceId)
      .then((rows) => { if (alive) setList(rows); })
      .catch((error) => { if (alive) { setList([]); setProblem(publicMessage(error, 'The templates could not be loaded. Please try again.')); } });
    return () => { alive = false; };
  }, [workspaceId]);

  const saved = (t: CrmEmailTemplate) => {
    setList((old) => [...(old ?? []).filter((x) => x.id !== t.id), t].sort((a, b) => a.name.localeCompare(b.name)));
    setEditing(null);
    toast.success(`Template “${t.name}” saved`);
  };

  const remove = async () => {
    const chosen = removing;
    setRemoving(null);
    if (!chosen) return;
    try {
      await deleteEmailTemplate(chosen.id);
      setList((old) => (old ?? []).filter((x) => x.id !== chosen.id));
      toast.success(`Template “${chosen.name}” deleted`);
    } catch (error) {
      toast.error(publicMessage(error, 'The template could not be deleted. Please try again.'));
    }
  };

  if (!workspaceId) {
    return <p className="max-w-3xl text-sm text-muted-foreground">Pick a workspace in the sidebar to see its email templates.</p>;
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        The words your CRM emails can start from. When you send, pick a template: its fill-in words, such as {'{{name}}'}, become the real name, number or amount. You can still change everything before it goes.
      </p>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      {list === null ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading templates</p>
      ) : (
        TEMPLATE_KINDS.map(({ kind, label }) => {
          const mine = list.filter((t) => t.kind === kind);
          return (
            <section key={kind} aria-label={label} className="overflow-hidden rounded-lg border border-border bg-background">
              <div className="flex min-h-11 items-center justify-between gap-2 border-b border-border px-4 py-2">
                <h3 className="text-sm font-semibold text-foreground">{label}</h3>
                <Button size="sm" variant="outline" onClick={() => setEditing({ kind, template: null })} aria-label={`New ${label.toLowerCase()} template`}>
                  <Plus aria-hidden /> New template
                </Button>
              </div>
              {mine.length === 0 ? (
                <p className="px-4 py-3 text-sm text-muted-foreground">No templates yet.</p>
              ) : (
                <ul>
                  {mine.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-2.5 last:border-0">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{t.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{t.subject || 'No subject'}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setEditing({ kind, template: t })} aria-label={`Edit ${t.name}`}><Pencil aria-hidden /></Button>
                        <Button size="sm" variant="ghost" onClick={() => setRemoving(t)} aria-label={`Delete ${t.name}`}><Trash2 aria-hidden /></Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })
      )}

      {editing && (
        <TemplateDialog workspaceId={workspaceId} editing={editing} onClose={() => setEditing(null)} onSaved={saved} />
      )}

      <AlertDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{removing?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>Emails already sent are not changed. The template can&apos;t be brought back.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

const TemplateDialog: React.FC<{
  workspaceId: string;
  editing: Editing;
  onClose: () => void;
  onSaved: (t: CrmEmailTemplate) => void;
}> = ({ workspaceId, editing, onClose, onSaved }) => {
  const id = useId();
  const { kind, template } = editing;
  const [name, setName] = useState(template?.name ?? '');
  const [subject, setSubject] = useState(template?.subject ?? '');
  const [body, setBody] = useState(template?.body ?? '');
  const [busy, setBusy] = useState(false);
  const title = template ? 'Edit template' : `New ${kindLabel(kind).toLowerCase()} template`;

  const save = async () => {
    setBusy(true);
    try {
      const input = { name: name.trim(), subject, body };
      onSaved(template ? await updateEmailTemplate(template.id, input) : await createEmailTemplate({ workspaceId, kind }, input));
    } catch (error) {
      toast.error(publicMessage(error, 'The template could not be saved. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>For: {kindLabel(kind)}.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input id={`${id}-name`} maxLength={120} disabled={busy} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-subject`}>Subject</Label>
            <Input id={`${id}-subject`} maxLength={200} disabled={busy} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-body`}>Message</Label>
            <Textarea id={`${id}-body`} rows={9} maxLength={20000} disabled={busy} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <div className="rounded-md border border-border p-3">
            <p className="text-xs font-medium text-foreground">Fill-in words you can use</p>
            <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              {TEMPLATE_FIELDS[kind].map((f) => (
                <li key={f.key} className="text-xs text-muted-foreground">
                  <code className="rounded bg-secondary px-1 text-foreground">{`{{${f.key}}}`}</code> {f.label}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !name.trim()} onClick={() => void save()}>
            {busy && <Loader2 className="animate-spin" aria-hidden />} Save template
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default EmailTemplatesSettings;
