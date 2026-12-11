import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmSend } from '@/components/common/ConfirmSend';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ChevronLeft, Copy, Loader2, Save, Send } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useSignroom } from '@/hooks/useSignroom';
import type { SignroomClient } from '@/services/signroom/client';
import { sendBlockers } from '@/lib/signroom/agreementFields';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { AiDraftDialog } from '@/components/signroom/agreements/AiDraftDialog';
import { EditorDocumentStep } from '@/components/signroom/agreements/EditorDocumentStep';
import { EditorRecipientsStep, newId } from '@/components/signroom/agreements/EditorRecipientsStep';
import { EditorFieldsStep } from '@/components/signroom/agreements/EditorFieldsStep';
import { EditorReviewStep } from '@/components/signroom/agreements/EditorReviewStep';
import { useReminderSetup } from '@/components/signroom/Reminders';
import { TextPromptDialog } from '@/components/signroom/agreements/TextPromptDialog';
import { SAVE_STATE_LABEL, useAgreementDraft } from '@/components/signroom/agreements/useAgreementDraft';
import { useConfirm } from '@/components/signroom/agreements/useConfirm';
import { downloadAgreementPdf, messageOf, uploadAgreementPdf } from '@/components/signroom/agreements/files';
import { readPdfWords } from '@/lib/signroom/pdfWords';
import type { UploadMode } from '@/components/signroom/agreements/EditorDocumentStep';
import { asksForSignature, type Agreement, type Client } from '../../../api/_signroom/shared/types';
import { usePartOpen } from '@/hooks/usePartOpen';

const STEPS = [
  { key: 'document', label: 'Document' },
  { key: 'recipients', label: 'Recipients' },
  { key: 'fields', label: 'Fields' },
  { key: 'review', label: 'Review and send' },
] as const;
type StepKey = (typeof STEPS)[number]['key'];

/** The four-step editor for a draft agreement: document, recipients, fields, then review and send. */
export const AgreementEditorPage: React.FC = () => {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const { client, workspaceId } = useSignroom();
  const [initial, setInitial] = useState<Agreement | null>(null);
  const [forClient, setForClient] = useState<Client | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    if (!workspaceId || !id) { setInitial(null); setLoading(false); return; }
    setLoading(true);
    setLoadError('');
    try {
      const agreement = await client.call<Agreement>(`agreements/${id}`);
      setInitial(agreement);
      client.call<Client[]>('clients')
        .then((list) => setForClient(list.find((c) => c.id === agreement.clientId) ?? null))
        .catch(() => setForClient(null));
    } catch (e) {
      setInitial(null);
      setLoadError(messageOf(e, 'Could not load this agreement.'));
    } finally {
      setLoading(false);
    }
  }, [client, workspaceId, id]);

  useEffect(() => { void load(); }, [load]);

  const me = useMemo(() => {
    const email = user?.email ?? '';
    return { name: user?.displayName?.trim() || email.split('@')[0] || '', email };
  }, [user?.email, user?.displayName]);

  if (!workspaceId) return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 bg-background px-4 py-12 text-center">
      <p className="text-sm text-muted-foreground">Pick a workspace in the sidebar to edit this agreement.</p>
    </main>
  );

  if (loading && !initial) return (
    <main className="flex flex-1 items-center justify-center bg-background">
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading agreement" />
    </main>
  );

  if (!initial) return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 bg-background px-4 py-12 text-center">
      <p role="alert" className="text-sm font-medium">{loadError || 'Agreement not found.'}</p>
      <Button asChild variant="outline">
        <Link to="/crm/agreements"><ChevronLeft aria-hidden />Back to agreements</Link>
      </Button>
    </main>
  );

  // Only a draft outside Trash can be edited: anything else is frozen and has its own page.
  if (initial.status !== 'Draft' || initial.trashedAt) return <Navigate to={`/crm/agreements/${initial.id}`} replace />;

  return <DraftEditor key={initial.id} initial={initial} forClient={forClient} client={client} me={me} />;
};

const DraftEditor: React.FC<{
  initial: Agreement;
  forClient: Client | null;
  client: SignroomClient;
  me: { name: string; email: string };
}> = ({ initial, forClient, client, me }) => {
  const navigate = useNavigate();
  const { workspaceId } = useSignroom();
  const [params, setParams] = useSearchParams();
  const { draft, saveState, update, save: saveDraft, adopt, latest, clearApproved } = useAgreementDraft(initial, client);
  const { ask, dialog: confirmDialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  // The owner can close "Send agreement" for one person (Team page, "Pages").
  const maySend = usePartOpen()('action_send_agreement');
  const [eligible, setEligible] = useState(false);
  /** "Send agreement" asks once more before the invitations go. */
  const [askSend, setAskSend] = useState(false);
  // The signing link always goes; a copy of the PDF goes with it unless this is unticked.
  const [attachPdf, setAttachPdf] = useState(true);
  /** The CRM mailbox chosen in From ('' : the default one). */
  const [fromMailbox, setFromMailbox] = useState('');
  // "Send reminders automatically": ticked as the workspace has it (Document settings) until the person changes it.
  const reminderSetup = useReminderSetup();
  const [reminderChoice, setReminderChoice] = useState<boolean | null>(null);
  const autoReminders = reminderChoice ?? reminderSetup.startOn;
  const [special, setSpecial] = useState(false);
  const [writeInstead, setWriteInstead] = useState(false);
  const [sendError, setSendError] = useState('');
  const [namingTemplate, setNamingTemplate] = useState(false);
  const [draftingWithAi, setDraftingWithAi] = useState(false);
  const [aiWritten, setAiWritten] = useState(false);
  const sendKey = useRef(newId());
  const top = useRef<HTMLElement>(null);

  // "No signature needed": nothing to place, so there is no Fields step.
  const signs = asksForSignature(draft);
  const steps = signs ? STEPS : STEPS.filter((s) => s.key !== 'fields');
  // The step is part of the address, so a reload or a shared link lands on the same step.
  const step = Math.max(0, steps.findIndex((s) => s.key === params.get('step')));
  const stepKey: StepKey = steps[step].key;
  const goTo = (index: number) => {
    const next = new URLSearchParams(params);
    if (index === 0) next.delete('step');
    else next.set('step', steps[index].key);
    setParams(next, { replace: true });
    top.current?.scrollIntoView?.({ block: 'start' });
  };
  const goToKey = (key: StepKey) => goTo(Math.max(0, steps.findIndex((s) => s.key === key)));

  /**
   * A save the person asked for (Save draft, a step, preparing the PDF, sending). The reminder that the text was
   * written by AI stays through the editor's own background saves and goes once the person has saved themselves.
   */
  const save = async (): Promise<Agreement | null> => {
    const saved = await saveDraft();
    if (saved) setAiWritten(false);
    return saved;
  };

  const blockers = sendBlockers(draft, me);

  /** A change to the text clears the placed fields and the prepared PDF, so it asks first when there are fields. */
  const applyText = (content: string) => update({ content, documentHash: undefined, pages: [], fields: [] });
  const editText = (content: string) => {
    if (latest().fields.length && !clearApproved.current) {
      void ask({
        title: 'Change the document?',
        description: 'Changing the document clears all placed fields and requires a new PDF review. Continue?',
        confirmLabel: 'Change document',
        cancelLabel: 'Keep fields',
        destructive: true,
      }).then((yes) => {
        if (!yes) return;
        clearApproved.current = true;
        applyText(content);
      });
      return;
    }
    applyText(content);
  };

  /** Puts an AI draft the person chose to use into the document. The dialog has already asked before replacing anything. */
  const applyAiDraft = (content: string) => {
    clearApproved.current = true;
    applyText(content);
    setAiWritten(true);
  };

  const prepare = async () => {
    if (!latest().content.trim()) {
      toast.error('Write the agreement first.');
      return;
    }
    const saved = await save();
    if (!saved) return;
    setBusy(true);
    try {
      adopt(await client.call<Agreement>(`agreements/${saved.id}/prepare`, {
        revision: saved.revision,
        clearFields: clearApproved.current,
      }));
      setWriteInstead(false);
      toast.success(asksForSignature(saved) ? 'The exact signing PDF is ready to review.' : 'The PDF is ready to review.');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  /** "Editable text": the PDF's words open in the editor. A PDF without words (a scan) is used as it is. */
  const openWords = async (file: File) => {
    setBusy(true);
    let words: { title: string; content: string } | null = null;
    try {
      words = await readPdfWords(new Uint8Array(await file.arrayBuffer()));
    } catch {
      words = null;
    } finally {
      setBusy(false);
    }
    if (!words) {
      toast.message('This PDF has no words to read (it may be a scan), so it is used as it is.');
      await upload(file, true);
      return;
    }
    const now = latest();
    if (now.content.trim() || now.fields.length) {
      const yes = await ask({
        title: 'Replace the text?',
        description: now.fields.length
          ? 'Put the words from the PDF in place of the current document? This clears every placed field.'
          : 'Put the words from the PDF in place of the text you have written?',
        confirmLabel: 'Replace text',
        cancelLabel: 'Keep my text',
        destructive: true,
      });
      if (!yes) return;
    }
    clearApproved.current = true;
    setWriteInstead(true);
    update({
      sourceKind: 'authored', content: words.content, documentHash: undefined, pages: [], fields: [],
      ...(words.title && !now.title.trim() ? { title: words.title } : {}),
    });
    toast.success('The words from the PDF are in the editor. Check them, then change what you need.');
  };

  const choose = (file: File, mode: UploadMode) => {
    if (mode === 'edit') void openWords(file);
    else void upload(file, mode === 'letterhead');
  };

  const upload = async (file: File, letterhead = true) => {
    let clear = false;
    if (latest().fields.length) {
      clear = await ask({
        title: 'Replace the document?',
        description: 'Replace the document and remove every field placement?',
        confirmLabel: 'Replace document',
        cancelLabel: 'Keep document',
        destructive: true,
      });
      if (!clear) return;
    }
    const saved = await save();
    if (!saved) return;
    setBusy(true);
    try {
      adopt(await uploadAgreementPdf(client, saved.id, file, saved.revision, clear, letterhead));
      setWriteInstead(false);
      toast.success('PDF validated and prepared. Review every page before placing fields.');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  /**
   * "Needs the client's signature" or "No signature needed". Placed fields go either way (it asks first), and a
   * document written here is made again, with or without the client's boxes.
   */
  const chooseSignature = async (needsSignature: boolean) => {
    const now = latest();
    if (needsSignature === asksForSignature(now)) return;
    if (now.fields.length) {
      const yes = await ask({
        title: 'Change the signature choice?',
        description: needsSignature
          ? 'This removes every placed field. Prepare the PDF again afterwards.'
          : 'This removes every placed field. Nothing is signed, so no fields are needed.',
        confirmLabel: 'Yes, change it',
        cancelLabel: 'Keep it',
      });
      if (!yes) return;
      clearApproved.current = true;
    }
    update({
      needsSignature,
      fields: [],
      ...(now.sourceKind === 'authored' ? { documentHash: undefined, pages: [] } : {}),
    });
  };

  const switchToWriting = async () => {
    if (latest().fields.length) {
      const yes = await ask({
        title: 'Write the document instead?',
        description: 'Switch to authored text and clear all field placements?',
        confirmLabel: 'Write instead',
        cancelLabel: 'Keep uploaded PDF',
        destructive: true,
      });
      if (!yes) return;
    }
    clearApproved.current = true;
    setWriteInstead(true);
    update({ sourceKind: 'authored', documentHash: undefined, pages: [], fields: [] });
  };

  const downloadSource = async () => {
    try {
      await downloadAgreementPdf(client, draft.id, 'source');
    } catch (e) {
      toast.error(messageOf(e));
    }
  };

  const next = async () => {
    const saved = await save();
    if (!saved) return;
    if (stepKey === 'document' && !saved.documentHash) {
      toast.error('Prepare the PDF or upload a document before continuing.');
      return;
    }
    if (stepKey === 'recipients') {
      // Sent to read: everybody only receives it, so any one person with an address is enough.
      const readers = !asksForSignature(saved);
      if (!saved.participants.some((p) => (readers || p.role === 'signer') && p.name && p.email)) {
        toast.error(readers ? 'Add at least one person with an email address.' : 'Add at least one named signer with an email address.');
        return;
      }
    }
    goTo(Math.min(steps.length - 1, step + 1));
  };

  const leave = async () => {
    if (await save()) navigate('/crm/agreements');
  };

  const send = async () => {
    setSendError('');
    const saved = await save();
    if (!saved) return;
    setBusy(true);
    try {
      const sent = await client.call<Agreement>(`agreements/${saved.id}/send`, {
        revision: saved.revision,
        eligible,
        attachPdf,
        ...(fromMailbox ? { fromMailbox } : {}),
        // The yes to the deadline reminders; said only where they are set up, and only for a document with a deadline to sign by.
        ...(reminderSetup.ready ? { autoReminders: autoReminders && asksForSignature(saved) && Boolean(saved.deadline) } : {}),
        specialRequirements: special,
        idempotencyKey: sendKey.current,
      });
      adopt(sent);
      if (!asksForSignature(saved) && (sent.status === 'Completed' || sent.status === 'Finalising')) {
        toast.success('Sent. Everyone gets the PDF by email. No signature is asked for.');
        navigate(`/crm/agreements/${sent.id}`);
        return;
      }
      const message = sent.status !== 'Awaiting signatures'
        ? 'This agreement was cancelled while it was being sent.'
        : saved.senderFirst
          ? 'Agreement prepared for your first signature.'
          : 'Agreement sent. Invitations are on their way.';
      if (sent.status === 'Awaiting signatures') toast.success(message);
      else toast.message(message);
      navigate(`/crm/agreements/${sent.id}`);
    } catch (e) {
      const message = messageOf(e);
      setSendError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  const saveTemplate = async (name: string) => {
    setBusy(true);
    try {
      await client.call(`agreements/${draft.id}/template`, { name });
      setNamingTemplate(false);
      toast.success('Template saved with recipient roles and field positions.');
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  const saveProblem = saveState === 'failed' || saveState === 'offline';

  return (
    // Not a scroll box of its own: the app's page area scrolls, so the preview beside the text can stay in view.
    <main ref={top} className="min-w-0 flex-1 bg-background">
      <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
        <div className="flex flex-col gap-3">
          <Button variant="ghost" size="sm" className="-ml-2.5 self-start text-muted-foreground" onClick={() => void leave()}>
            <ChevronLeft aria-hidden />Agreements
          </Button>
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
            <div className="min-w-0 flex-1 basis-72">
              <h1 className="break-words text-2xl font-semibold tracking-tight text-foreground">{draft.title || 'Untitled agreement'}</h1>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                {forClient && (forClient.crmCompanyId
                  ? <Link to={`/crm/companies/${forClient.crmCompanyId}`} className="text-foreground hover:underline">{forClient.name}</Link>
                  : <span>{forClient.name}</span>)}
                {draft.dealId && <Link to={`/crm/deals/${draft.dealId}`} className="hover:text-foreground hover:underline">· View deal</Link>}
                <span>{forClient ? '· ' : ''}{draft.type} · Draft</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span
                role="status"
                aria-live="polite"
                className={cn('inline-flex items-center gap-1.5 text-xs', saveProblem ? 'text-destructive' : 'text-muted-foreground')}
              >
                {saveState === 'saved' && <Check className="h-3.5 w-3.5" aria-hidden />}
                {SAVE_STATE_LABEL[saveState]}
              </span>
              <Button variant="outline" disabled={busy} onClick={() => void save()}>
                <Save aria-hidden /> Save draft
              </Button>
            </div>
          </div>
        </div>

        <nav aria-label="Steps">
          <ol className="flex flex-wrap gap-1.5">
            {steps.map((s, i) => (
              <li key={s.key} className="min-w-0 flex-1 basis-36">
                <button
                  type="button"
                  aria-current={step === i ? 'step' : undefined}
                  onClick={async () => { if (await save()) goTo(i); }}
                  className={cn(
                    'flex min-h-[44px] w-full items-center gap-2 rounded-md border px-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9',
                    step === i
                      ? 'border-foreground bg-secondary font-medium text-foreground'
                      : 'border-border text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'grid h-5 w-5 shrink-0 place-items-center rounded-full text-[0.6875rem] font-semibold tabular-nums',
                      step > i ? 'bg-success text-success-foreground' : step === i ? 'bg-foreground text-background' : 'bg-secondary text-muted-foreground',
                    )}
                  >
                    {step > i ? <Check className="h-3 w-3" /> : i + 1}
                  </span>
                  <span className="truncate">{s.label}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        {stepKey === 'document' ? (
          <EditorDocumentStep
            draft={draft}
            workspaceId={draft.workspaceId}
            busy={busy}
            uploaded={draft.sourceKind === 'upload' && !writeInstead}
            onTitle={(title) => update({ title })}
            onText={editText}
            onUpload={choose}
            onWriteInstead={() => void switchToWriting()}
            onPrepare={() => void prepare()}
            onDownloadSource={() => void downloadSource()}
            onDraftWithAi={() => setDraftingWithAi(true)}
            aiWritten={aiWritten}
            needsSignature={signs}
            onNeedsSignature={(value) => void chooseSignature(value)}
          />
        ) : stepKey === 'recipients' ? (
          <EditorRecipientsStep draft={draft} me={me} update={update} />
        ) : stepKey === 'fields' ? (
          <EditorFieldsStep draft={draft} update={update} onGoTo={goToKey} me={me} />
        ) : (
          <EditorReviewStep
            draft={draft}
            update={update}
            eligible={eligible}
            onEligible={setEligible}
            attachPdf={attachPdf}
            onAttachPdf={setAttachPdf}
            workspaceId={workspaceId}
            fromMailbox={fromMailbox}
            onFromMailbox={setFromMailbox}
            reminders={{ ready: reminderSetup.ready, on: autoReminders, onChange: setReminderChoice }}
            special={special}
            onSpecial={setSpecial}
            blockers={blockers}
            sendError={sendError}
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <Button variant="outline" onClick={() => (step ? goTo(step - 1) : void leave())}>
            <ArrowLeft aria-hidden /> {step ? 'Back' : 'Close draft'}
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            {step === steps.length - 1 && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={async () => { if (await save()) setNamingTemplate(true); }}
              >
                <Copy aria-hidden /> Save as template
              </Button>
            )}
            {step < steps.length - 1 ? (
              <Button disabled={busy} onClick={() => void next()}>
                Save and continue <ArrowRight aria-hidden />
              </Button>
            ) : maySend && (
              signs ? (
                <Button disabled={busy || !eligible || special || blockers.length > 0} onClick={() => (draft.senderFirst ? void send() : setAskSend(true))}>
                  {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
                  {busy ? 'Preparing…' : draft.senderFirst ? 'Prepare for my first signature' : 'Send agreement'}
                </Button>
              ) : (
                // Sent to read: nothing to sign, so no signing confirmation. It still asks before it sends.
                <Button disabled={busy || blockers.length > 0} onClick={() => setAskSend(true)}>
                  {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
                  {busy ? 'Sending…' : 'Send to read'}
                </Button>
              )
            )}
          </div>
        </div>
      </div>
      {signs ? (
        <ConfirmSend
          open={askSend}
          onOpenChange={setAskSend}
          title="Send this agreement?"
          to={draft.participants.filter((p) => p.role === 'signer').map((p) => p.name || p.email).join(', ') || 'the client'}
          what={draft.subject || `Please sign: ${draft.title}`}
          note={reminderSetup.ready && autoReminders && draft.deadline
            ? 'Reminders then go by themselves 2 days before the deadline and on the day, to anyone who has not signed.'
            : undefined}
          onYes={() => { setAskSend(false); void send(); }}
        />
      ) : (
        <ConfirmSend
          open={askSend}
          onOpenChange={setAskSend}
          title="Send this document to read?"
          to={draft.participants.map((p) => p.name || p.email).join(', ') || 'the client'}
          what={draft.subject || `For you to read: ${draft.title}`}
          note="No signature is asked for. The PDF is attached to the email."
          onYes={() => { setAskSend(false); void send(); }}
        />
      )}

      {confirmDialog}
      <AiDraftDialog
        open={draftingWithAi}
        onOpenChange={setDraftingWithAi}
        agreement={draft}
        clientName={forClient?.name}
        wouldReplace={() => Boolean(latest().content.trim() || latest().fields.length)}
        // Anything just typed is saved first: a background save landing mid-draft would make the server refuse it as changed.
        beforeDraft={async () => Boolean(await saveDraft())}
        onUse={applyAiDraft}
      />
      <TextPromptDialog
        open={namingTemplate}
        onOpenChange={setNamingTemplate}
        title="Save as template"
        description="The template keeps the document, the recipient roles and the field positions."
        label="Template name"
        initialValue={draft.title}
        maxLength={100}
        confirmLabel="Save template"
        busy={busy}
        onConfirm={(name) => void saveTemplate(name)}
      />
    </main>
  );
};

export default AgreementEditorPage;
