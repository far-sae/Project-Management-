// CRM Settings -> Email: everything about the email the CRM sends, kept apart
// from the Email page. The CRM's own mailboxes and which one is the default,
// how their replies are read into the CRM inbox, who the emails are from, the
// signature under them, the day's limit of emails to leads and the company's
// sending hours.
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Workspace } from '../../../../api/_signroom/shared/types';
import { useSignroom } from '@/hooks/useSignroom';
import { errorSentence } from '@/lib/signroom/billing';
import { SMTP_PROVIDERS, type SmtpProviderId } from '@/lib/signroom/emailConnection';
import {
  DAY_LABELS, IMAP_PRESETS, KIND_LABEL, hourLabel, readingSentence, timeZones,
  type CrmEmailSettings as Settings, type CrmEmailView, type MailboxView,
} from '@/lib/crmEmail';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, FIELD } from '@/components/signroom/billing/shared';
import { SenderCard } from '@/components/signroom/branding/SenderCard';
import { EmailConnectionPanel } from '@/components/signroom/email/EmailConnectionPanel';
import { FROM_SELECT } from './FromMailboxField';

interface SessionView { workspace: Workspace; role: 'Owner' | 'Member' }

export const CrmEmailSettings: React.FC = () => {
  const { client, workspaceId } = useSignroom();
  const [session, setSession] = useState<SessionView | null>(null);
  const [view, setView] = useState<CrmEmailView | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const [s, v] = await Promise.all([client.call<SessionView>('session'), client.call<CrmEmailView>('crm-email')]);
      setSession(s);
      setView(v);
      setError('');
    } catch (err) {
      setError(errorSentence(err));
    }
  }, [client, workspaceId]);

  useEffect(() => { void load(); }, [load]);

  if (!workspaceId) return <p className="text-sm text-muted-foreground">Choose a workspace to see its email settings.</p>;
  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!session || !view) {
    return (
      <div className="py-10 text-center">
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading email settings" />
      </div>
    );
  }
  const readOnly = !view.canChange;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        The email the CRM sends: invoices, receipts, agreements, emails to leads, agent emails and meeting invites. It is apart from the Email page.
      </p>
      <MailboxesCard view={view} onView={setView} readOnly={readOnly} />
      {/* The first mailbox, or a Google or Microsoft sign-in. */}
      <EmailConnectionPanel readOnly={readOnly} onChanged={() => void load()} />
      <SenderCard
        workspace={session.workspace}
        readOnly={readOnly}
        onSaved={(workspace) => setSession((old) => (old ? { ...old, workspace } : old))}
        onRefused={(err, fallback) => { if (err !== undefined) toast.error(typeof err === 'string' ? err : errorSentence(err, fallback)); }}
      />
      <SendingCard settings={view.settings} readOnly={readOnly} onView={setView} />
    </div>
  );
};

/** The CRM's mailboxes: the default one, making another the default, checking, removing, and reading replies. */
const MailboxesCard: React.FC<{ view: CrmEmailView; onView: (v: CrmEmailView) => void; readOnly: boolean }> = ({ view, onView, readOnly }) => {
  const { client } = useSignroom();
  const [busy, setBusy] = useState('');
  const [reading, setReading] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const act = async (key: string, path: string, body: Record<string, unknown>, done?: string) => {
    setBusy(key);
    try {
      const out = await client.call<CrmEmailView | { verified: boolean; error?: string; view: CrmEmailView }>(path, body);
      if ('view' in out) {
        onView(out.view);
        if (out.verified) toast.success(done ?? 'Checked. The mailbox is working.');
        else toast.error(out.error || 'The mailbox could not be checked.');
        return out.verified;
      }
      onView(out);
      if (done) toast.success(done);
      return true;
    } catch (err) {
      toast.error(errorSentence(err));
      return false;
    } finally {
      setBusy('');
    }
  };

  return (
    <Card title="Mailboxes">
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted-foreground">
          CRM email goes from the default mailbox. When there are two or more, each send window has a From choice.
          {!view.available && ' Emails go from TaskCalendar until a mailbox can be used.'}
        </p>
        {view.mailboxes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No mailbox yet. Emails go from TaskCalendar.</p>
        ) : (
          <ul aria-label="CRM mailboxes" className="flex flex-col divide-y divide-border rounded-md border border-border">
            {view.mailboxes.map((m) => (
              <li key={m.id} className="flex flex-col gap-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-all font-medium text-foreground">{m.email}</span>
                  <span className="text-xs text-muted-foreground">{KIND_LABEL[m.kind]}</span>
                  {m.isDefault && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">Default</span>}
                  {!m.ready && <span className="text-xs text-destructive">{m.problem || 'Not ready to send.'}</span>}
                </div>
                <p className="text-xs text-muted-foreground">{readingSentence(m)}</p>
                {!readOnly && (
                  <div className="flex flex-wrap gap-2">
                    {m.ready && !m.isDefault && (
                      <Button size="sm" variant="outline" disabled={!!busy} aria-label={`Make ${m.email} the default`} onClick={() => void act(m.id, 'crm-email/default', { id: m.id }, `Emails now go from ${m.email}.`)}>
                        Make default
                      </Button>
                    )}
                    {m.kind === 'smtp' && !m.ready && m.id !== 'main' && (
                      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(m.id, 'crm-email/check', { id: m.id })}>Check again</Button>
                    )}
                    {m.kind === 'smtp' && (
                      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setReading(reading === m.id ? null : m.id)}>
                        {m.reading === 'off' ? 'Read replies' : 'Reading details'}
                      </Button>
                    )}
                    {m.id !== 'main' && m.id !== 'oauth' && (removing === m.id ? (
                      <>
                        <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => void act(m.id, 'crm-email/remove', { id: m.id }, 'Mailbox removed.').then(() => setRemoving(null))}>Yes, remove it</Button>
                        <Button size="sm" variant="outline" onClick={() => setRemoving(null)}>Keep it</Button>
                      </>
                    ) : (
                      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setRemoving(m.id)}>Remove</Button>
                    ))}
                  </div>
                )}
                {!readOnly && reading === m.id && (
                  <ReadingForm mailbox={m} busy={busy === `read:${m.id}`} onSave={(body) => act(`read:${m.id}`, 'crm-email/reading', { id: m.id, ...body }, body.off ? 'Replies are no longer read.' : 'Replies from this mailbox now show in the CRM inbox.').then((ok) => { if (ok) setReading(null); })} />
                )}
              </li>
            ))}
          </ul>
        )}
        {!readOnly && (adding ? (
          <AddMailboxForm busy={busy === 'add'} onCancel={() => setAdding(false)} onAdd={(body) => act('add', 'crm-email/add', body, `Added. ${String(body.email)} can send.`).then((ok) => { if (ok) setAdding(false); })} />
        ) : (
          <div><Button variant="outline" onClick={() => setAdding(true)}>Add another mailbox</Button></div>
        ))}
      </div>
    </Card>
  );
};

/** The IMAP details that let the CRM read a mailbox's replies. Only messages from people the CRM wrote to are read. */
const ReadingForm: React.FC<{ mailbox: MailboxView; busy: boolean; onSave: (body: Record<string, unknown>) => void }> = ({ mailbox, busy, onSave }) => {
  const id = useId();
  const [host, setHost] = useState(mailbox.imap?.host ?? '');
  const [port, setPort] = useState(String(mailbox.imap?.port ?? 993));
  const [username, setUsername] = useState(mailbox.imap?.username ?? '');
  const [password, setPassword] = useState('');
  return (
    <form className="flex flex-col gap-3 rounded-md border border-border p-3" onSubmit={(e) => { e.preventDefault(); onSave({ host, port: Number(port), username, password }); }}>
      <p className="text-xs text-muted-foreground">
        The CRM signs in to this mailbox to find replies from people it wrote to. Nothing else in the mailbox is read or kept.
        Leave the user name and password empty to use the ones the mailbox sends with.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={FIELD}>
          <Label htmlFor={`${id}-host`}>IMAP server</Label>
          <Input id={`${id}-host`} value={host} placeholder={IMAP_PRESETS.gmail} onChange={(e) => setHost(e.target.value)} />
        </div>
        <div className={FIELD}>
          <Label htmlFor={`${id}-port`}>Port</Label>
          <select id={`${id}-port`} className={FROM_SELECT} value={port} onChange={(e) => setPort(e.target.value)}>
            <option value="993">993 (SSL/TLS)</option>
            <option value="143">143</option>
          </select>
        </div>
        <div className={FIELD}>
          <Label htmlFor={`${id}-user`}>User name</Label>
          <Input id={`${id}-user`} value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        <div className={FIELD}>
          <Label htmlFor={`${id}-password`}>Password</Label>
          <Input id={`${id}-password`} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="animate-spin" aria-hidden />}Save and check</Button>
        {mailbox.reading !== 'off' && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onSave({ off: true })}>Stop reading replies</Button>}
      </div>
    </form>
  );
};

/** One more mailbox, with its password (or app password). It is checked once when it is added. */
const AddMailboxForm: React.FC<{ busy: boolean; onAdd: (body: Record<string, unknown>) => void; onCancel: () => void }> = ({ busy, onAdd, onCancel }) => {
  const id = useId();
  const [provider, setProvider] = useState<SmtpProviderId>('gmail');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('465');
  return (
    <form
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onAdd({ provider, email: email.trim(), password, ...(provider === 'custom' ? { host: host.trim(), port: Number(port), security: port === '465' ? 'tls' : 'starttls' } : {}) });
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={FIELD}>
          <Label htmlFor={`${id}-provider`}>Email provider</Label>
          <select id={`${id}-provider`} className={FROM_SELECT} value={provider} onChange={(e) => setProvider(e.target.value as SmtpProviderId)}>
            {SMTP_PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
        <div className={FIELD}>
          <Label htmlFor={`${id}-email`}>Email address</Label>
          <Input id={`${id}-email`} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className={FIELD}>
          <Label htmlFor={`${id}-password`}>Password or app password</Label>
          <Input id={`${id}-password`} type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {provider === 'custom' && (
          <>
            <div className={FIELD}>
              <Label htmlFor={`${id}-host`}>SMTP server</Label>
              <Input id={`${id}-host`} required value={host} placeholder="smtp.example.com" onChange={(e) => setHost(e.target.value)} />
            </div>
            <div className={FIELD}>
              <Label htmlFor={`${id}-port`}>Port</Label>
              <select id={`${id}-port`} className={FROM_SELECT} value={port} onChange={(e) => setPort(e.target.value)}>
                <option value="465">465 (SSL/TLS)</option>
                <option value="587">587 (STARTTLS)</option>
                <option value="2525">2525 (STARTTLS)</option>
              </select>
            </div>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="animate-spin" aria-hidden />}Add and check</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
};

const HOURS = Array.from({ length: 25 }, (_, h) => h);

/** The signature, the day's limit of emails to leads, and the company's sending hours: one save. */
const SendingCard: React.FC<{ settings: Settings; readOnly: boolean; onView: (v: CrmEmailView) => void }> = ({ settings, readOnly, onView }) => {
  const id = useId();
  const { client } = useSignroom();
  const [form, setForm] = useState(settings);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setForm((old) => ({ ...old, [key]: value }));
  const toggleDay = (day: number) => set('days', form.days.includes(day) ? form.days.filter((d) => d !== day) : [...form.days, day].sort());

  const save = async () => {
    setBusy(true);
    try {
      const view = await client.call<CrmEmailView>('crm-email/settings', {
        signature: form.signature, dailyLimit: Number(form.dailyLimit), hoursOn: form.hoursOn, timeZone: form.timeZone,
        days: form.days, startHour: form.startHour, endHour: form.endHour,
      });
      onView(view);
      setForm(view.settings);
      toast.success('Email settings saved.');
    } catch (err) {
      toast.error(errorSentence(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Signature, limit and sending hours">
      <form className="flex flex-col gap-4 p-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className={FIELD}>
          <Label htmlFor={`${id}-signature`}>Signature</Label>
          <Textarea id={`${id}-signature`} rows={4} maxLength={2000} disabled={readOnly} value={form.signature} onChange={(e) => set('signature', e.target.value)} />
          <p className="text-xs text-muted-foreground">It goes under every CRM email. Codes and tests never carry it.</p>
        </div>
        <div className={FIELD}>
          <Label htmlFor={`${id}-limit`}>Emails to leads a day</Label>
          <Input id={`${id}-limit`} type="number" min={1} max={2000} className="max-w-[10rem]" disabled={readOnly} value={form.dailyLimit} onChange={(e) => set('dailyLimit', Number(e.target.value))} />
          <p className="text-xs text-muted-foreground">Emails from a lead&apos;s page, agent emails and meeting invites. Over the limit they wait for the next day. Invoices, receipts and agreements are never held.</p>
        </div>
        <fieldset className="flex flex-col gap-3 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-medium text-foreground">Sending hours</legend>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" className="h-4 w-4 accent-primary" disabled={readOnly} checked={form.hoursOn} onChange={(e) => set('hoursOn', e.target.checked)} />
            Send emails to leads only in these hours
          </label>
          <p className="text-xs text-muted-foreground">Outside them an email waits and goes at the next allowed time. Before you send, you are told when it goes.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className={FIELD}>
              <Label htmlFor={`${id}-zone`}>Time zone</Label>
              <select id={`${id}-zone`} className={FROM_SELECT} disabled={readOnly} value={form.timeZone} onChange={(e) => set('timeZone', e.target.value)}>
                {timeZones(form.timeZone).map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </div>
            <div className={FIELD}>
              <Label htmlFor={`${id}-start`}>From</Label>
              <select id={`${id}-start`} className={FROM_SELECT} disabled={readOnly} value={form.startHour} onChange={(e) => set('startHour', Number(e.target.value))}>
                {HOURS.slice(0, 24).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </select>
            </div>
            <div className={FIELD}>
              <Label htmlFor={`${id}-end`}>Until</Label>
              <select id={`${id}-end`} className={FROM_SELECT} disabled={readOnly} value={form.endHour} onChange={(e) => set('endHour', Number(e.target.value))}>
                {HOURS.slice(1).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </select>
            </div>
          </div>
          <div role="group" aria-label="Days" className="flex flex-wrap gap-3">
            {DAY_LABELS.map((d) => (
              <label key={d.day} className="flex items-center gap-1.5 text-sm text-foreground">
                <input type="checkbox" className="h-4 w-4 accent-primary" disabled={readOnly} checked={form.days.includes(d.day)} onChange={() => toggleDay(d.day)} aria-label={d.long} />
                {d.short}
              </label>
            ))}
          </div>
        </fieldset>
        {!readOnly && (
          <div>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" aria-hidden />}Save email settings</Button>
          </div>
        )}
      </form>
    </Card>
  );
};

export default CrmEmailSettings;
