import React, { useId, useMemo, useState } from 'react';
import { Plus, Trash2, Users } from 'lucide-react';
import { useCrmContacts } from '@/hooks/useCrmHub';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { asksForSignature, type Agreement, type Participant } from '../../../../api/_signroom/shared/types';
import { EmailComposer } from '@/components/crmHub/EmailComposer';
import { READ_EMAIL } from '@/lib/crmEmailTemplates';
import { asksToSign } from '@/lib/signroom/agreementFields';
import { Card, CheckRow } from './Card';

export const MAX_RECIPIENTS = 12;
export const newId = (): string => crypto.randomUUID();

interface EditorRecipientsStepProps {
  draft: Agreement;
  /** The signed-in sender, for "Add myself" and "I sign first". */
  me: { name: string; email: string };
  update: (patch: Partial<Agreement>) => void;
}

/** Step 2: who signs, who only gets a copy, the order, and the words of the invitation. */
export const EditorRecipientsStep: React.FC<EditorRecipientsStepProps> = ({ draft, me, update }) => {
  const id = useId();
  const people = draft.participants;
  // "No signature needed": everybody gets the document, nobody signs.
  const signs = asksForSignature(draft);

  const patch = (participantId: string, change: Partial<Participant>) =>
    update({ participants: people.map((p) => (p.id === participantId ? { ...p, ...change } : p)) });

  /** Fields belong to signers: a recipient who leaves, or turns into a copy, loses theirs. */
  const withoutFieldsOf = (participantId: string) => draft.fields.filter((f) => f.participantId !== participantId);

  const [picking, setPicking] = useState(false);

  /** An old "I sign first" draft, switched off: the sender leaves the list with their fields, and the rest move up. */
  const stopSigningFirst = () => {
    const mine = me.email.trim().toLowerCase();
    const kept = people.filter((p) => p.email.trim().toLowerCase() !== mine).map((p, i) => ({ ...p, order: i + 1 }));
    const keptIds = new Set(kept.map((p) => p.id));
    update({ senderFirst: false, participants: kept, fields: draft.fields.filter((f) => keptIds.has(f.participantId)) });
  };

  /** A lead or client from the CRM: fills the first empty row, or is added as a new signer. */
  const addFromCrm = (person: { name: string; email: string }) => {
    setPicking(false);
    const empty = people.find((p) => !p.name.trim() && !p.email.trim());
    if (empty) {
      patch(empty.id, person);
      return;
    }
    if (people.length >= MAX_RECIPIENTS) {
      toast.error('Use at most 12 recipients.');
      return;
    }
    update({ participants: [...people, { id: newId(), ...person, role: 'signer', order: people.length + 1, progress: 'waiting', version: 0 }] });
  };

  const add = (myself = false) => {
    if (people.length >= MAX_RECIPIENTS) {
      toast.error('Use at most 12 recipients.');
      return;
    }
    update({
      participants: [...people, {
        id: newId(),
        name: myself ? me.name : '',
        email: myself ? me.email : '',
        role: 'signer',
        order: people.length + 1,
        progress: 'waiting',
        version: 0,
      }],
    });
  };

  return (
    <Card
      title={signs ? 'Who needs to sign?' : 'Who gets it?'}
      note={signs
        ? 'The client signs. Add them, or pick them from the CRM. Copy recipients receive completion access only.'
        : 'Everyone here gets the PDF by email. No signature is asked for.'}
    >
      <div className="flex flex-col gap-4 p-4">
        {people.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            {signs ? 'No recipients yet. Add the person who needs to sign.' : 'No recipients yet. Add the person who gets the document.'}
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {people.map((p, i) => (
              <li key={p.id} className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
                <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold tabular-nums text-muted-foreground">
                  {i + 1}
                </span>
                <div className="flex min-w-0 flex-1 basis-44 flex-col gap-1.5">
                  <Label htmlFor={`${id}-${p.id}-name`}>Full name</Label>
                  <Input id={`${id}-${p.id}-name`} value={p.name} maxLength={150} autoComplete="off" onChange={(e) => patch(p.id, { name: e.target.value })} />
                </div>
                <div className="flex min-w-0 flex-1 basis-52 flex-col gap-1.5">
                  <Label htmlFor={`${id}-${p.id}-email`}>Email address</Label>
                  <Input id={`${id}-${p.id}-email`} type="email" value={p.email} maxLength={254} autoComplete="off" onChange={(e) => patch(p.id, { email: e.target.value })} />
                </div>
                {signs && <div className="flex w-44 flex-col gap-1.5">
                  <Label htmlFor={`${id}-${p.id}-role`}>Role</Label>
                  <Select
                    value={p.role}
                    onValueChange={(role) => update({
                      participants: people.map((x) => (x.id === p.id ? { ...x, role: role as Participant['role'] } : x)),
                      fields: withoutFieldsOf(p.id),
                    })}
                  >
                    <SelectTrigger id={`${id}-${p.id}-role`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="signer">Signer</SelectItem>
                      <SelectItem value="copy">Completion copy</SelectItem>
                    </SelectContent>
                  </Select>
                </div>}
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  aria-label={`Remove ${p.name || 'recipient'}`}
                  onClick={() => update({ participants: people.filter((x) => x.id !== p.id), fields: withoutFieldsOf(p.id) })}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ol>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => add()}><Plus aria-hidden /> Add recipient</Button>
          <Popover open={picking} onOpenChange={setPicking}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline"><Users aria-hidden /> Add from the CRM</Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 p-0">
              {/* Mounted only while open: the CRM list is read when it is needed. */}
              {picking && <CrmPeoplePicker onPick={addFromCrm} taken={people.map((p) => p.email.trim().toLowerCase())} />}
            </PopoverContent>
          </Popover>
        </div>

        {signs && <div className="flex flex-col gap-1 rounded-lg border border-border px-3 py-2">
          {/* Only the client signs. An older draft that was set to "I sign first" can still be switched off here. */}
          {draft.senderFirst && (
            <CheckRow checked onChange={(checked) => { if (!checked) stopSigningFirst(); }}>
              I sign first, then choose when to send to the other company
              <span className="block text-xs text-muted-foreground">Untick this: only the client signs.</span>
            </CheckRow>
          )}
          <CheckRow checked={draft.sequential} disabled={Boolean(draft.senderFirst)} onChange={(checked) => update({ sequential: checked })}>
            Sign in order
            <span className="block text-xs text-muted-foreground">
              The list above sets the order. Copy recipients are invited only after completion.
            </span>
          </CheckRow>
        </div>}

        {/* The email the client gets: from a template, typed, or written by AI. It goes as written; only the
            signing link is added. A document only to read has no link, and AI is told that nobody signs. */}
        <EmailComposer
          kind="agreement"
          aiKind={signs ? undefined : 'document'}
          start={signs ? undefined : READ_EMAIL}
          workspaceId={draft.workspaceId}
          values={{ name: (signs ? draft.participants.find((p) => p.role === 'signer') : draft.participants[0])?.name ?? '', title: draft.title }}
          value={{ subject: draft.subject, body: draft.message }}
          onChange={(next) => update({ subject: next.subject, message: next.body })}
          subjectMax={150}
          bodyMax={2000}
          placeholders={{
            subject: signs ? `Please sign: ${draft.title}` : `For you to read: ${draft.title}`,
            body: signs ? 'A short note to introduce the agreement.' : 'A short note to introduce the document.',
          }}
        />
        {/* Words left from when it was to be signed, or from a template for signing: said here, where they are changed. */}
        {!signs && asksToSign(`${draft.subject}\n${draft.message}`) && (
          <p role="alert" className="text-sm text-destructive">
            This email asks the person to sign, but this document needs no signature. Change it, or use Write with AI to write it again.
          </p>
        )}
      </div>
    </Card>
  );
};

export default EditorRecipientsStep;

const CLIENT_STAGES = new Set(['customer', 'evangelist']);

/** The CRM's leads and clients that have an email address, to search and pick from. */
const CrmPeoplePicker: React.FC<{ onPick: (person: { name: string; email: string }) => void; taken: string[] }> = ({ onPick, taken }) => {
  const id = useId();
  const { items, loading } = useCrmContacts();
  const [search, setSearch] = useState('');
  const people = useMemo(() => {
    const words = search.trim().toLowerCase();
    return items
      .filter((c) => c.email?.trim())
      .map((c) => ({
        id: c.id,
        name: [c.firstName, c.lastName].filter(Boolean).join(' ').trim() || c.email!.trim(),
        email: c.email!.trim(),
        client: CLIENT_STAGES.has(c.lifecycleStage),
      }))
      .filter((p) => !words || `${p.name} ${p.email}`.toLowerCase().includes(words))
      .slice(0, 50);
  }, [items, search]);

  return (
    <div className="flex flex-col">
      <div className="border-b border-border p-2">
        <Input
          autoFocus value={search} onChange={(e) => setSearch(e.target.value)}
          aria-label="Search leads and clients" placeholder="Search by name or email"
        />
      </div>
      <ul role="listbox" aria-label="Leads and clients" id={`${id}-list`} className="max-h-72 overflow-y-auto p-1">
        {people.map((p) => {
          const already = taken.includes(p.email.toLowerCase());
          return (
            <li
              key={p.id} role="option" aria-selected={false} aria-disabled={already} tabIndex={already ? -1 : 0}
              onClick={() => { if (!already) onPick({ name: p.name, email: p.email }); }}
              onKeyDown={(e) => { if (!already && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onPick({ name: p.name, email: p.email }); } }}
              className={already
                ? 'flex cursor-default items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm opacity-50'
                : 'flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none'}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium text-foreground">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{p.email}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{already ? 'Added' : p.client ? 'Client' : 'Lead'}</span>
            </li>
          );
        })}
        {people.length === 0 && (
          <li className="px-2 py-6 text-center text-sm text-muted-foreground">
            {loading ? 'Loading…' : search.trim() ? 'Nobody matches.' : 'No leads or clients with an email address yet.'}
          </li>
        )}
      </ul>
    </div>
  );
};
