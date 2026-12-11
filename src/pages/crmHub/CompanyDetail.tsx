import { publicMessage } from '@/lib/publicError';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { format, formatDistanceToNow } from 'date-fns';
import {
  ChevronLeft, Handshake, Linkedin, Loader2, Mail, MoreHorizontal, Pencil, Phone, Plus, StickyNote, User,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { RecordEdits } from '@/components/crmHub/RecordEdits';
import { useCrmCurrency } from '@/context/CrmCurrencyContext';
import { useCrmDealStages } from '@/hooks/useCrmHub';
import { useDealMoney } from '@/hooks/useDealMoney';
import { getCompany, deleteCompany, updateCompany } from '@/services/supabase/crmHub/companies';
import { EditableFact } from '@/components/crmHub/EditableFact';
import { SmartFieldValue } from '@/components/crmHub/SmartFieldValue';
import { RecordEmailCheck, RecordPhoneCheck } from '@/components/crmHub/RecordChecks';
import type { UpdateCompanyInput } from '@/types/crmHub';
import { listContacts } from '@/services/supabase/crmHub/contacts';
import { listDeals } from '@/services/supabase/crmHub/deals';
import { listActivities } from '@/services/supabase/crmHub/activities';
import { createTask, listTasks } from '@/services/supabase/crmHub/tasks';
import { listNotes, createNote } from '@/services/supabase/crmHub/notes';
import type {
  CrmCompany, CrmContact, CrmDeal, CrmActivity, CrmTask, CrmNote,
} from '@/types/crmHub';
import {
  companyAddressLines, companyDealSummary, companyDomain, companyRelationship, dealHandoffState,
  dealStatusPill, websiteHref,
} from '@/lib/crmCompany';
import { ACTIVITY_LABEL } from '@/lib/crmActivityLabel';
import { LEAD_STEPS, leadName, leadStep } from '@/lib/crmFlow';
import { cn } from '@/lib/utils';
import { StatStrip } from '@/components/common/StatStrip';
import { SignalLine } from '@/components/crmHub/signals/SignalLine';
import { StatusPill } from '@/components/common/StatusPill';
import { CompanyFormDialog } from '@/components/crmHub/CompanyFormDialog';
import { Button } from '@/components/ui/button';
import { CallDialog } from '@/components/crmHub/CallDialog';
import { LeadEmailDialog } from '@/components/crmHub/LeadEmailDialog';
import { CallRecording, recordedCallId } from '@/components/crmHub/CallRecording';
import { useCalling } from '@/hooks/useCalling';
import { useActivityPages } from '@/hooks/useActivityPages';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';
import { NOTE_WORDS } from '@/components/crmHub/LeadNotes';
import { usePartOpen } from '@/hooks/usePartOpen';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useStayInWorkspace } from '@/hooks/useStayInWorkspace';
import { AgreementsPanel } from '@/components/signroom/agreements/AgreementsPanel';
import { InvoicesPanel } from '@/components/signroom/billing/InvoicesPanel';
import { CompanyAccountPanel } from '@/components/signroom/billing/CompanyAccountPanel';
import { BillingPlansPanel } from '@/components/signroom/billing/BillingPlansPanel';
import { liveChannel } from '@/services/supabase/liveChannel';

const BOX = 'overflow-hidden rounded-lg border border-border bg-card';
/** One row of a list inside a card. */
const ROW = 'border-b border-border/60 px-4 py-2.5 last:border-0';
/** How many rows a card on the right shows before "Show all". */
const SHORT_LIST = 5;
/** How many timeline entries the page loads at first. Older ones are fetched as pages need them. */
const ACTIVITY_BATCH = 100;

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const dateTime = (date: Date): string => format(date, 'd MMM yyyy, HH:mm');
const startOfToday = (): number => new Date(new Date().setHours(0, 0, 0, 0)).getTime();

/** A bordered card with a title row. */
const Card: React.FC<{
  title: string;
  count?: number;
  action?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, count, action, children }) => {
  const headingId = useId();
  return (
    <section className={BOX} aria-labelledby={headingId}>
      <div className="flex min-h-11 items-center justify-between gap-3 border-b border-border px-4">
        <h2 id={headingId} className="text-sm font-semibold text-foreground">
          {title}
          {count != null && <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{count}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
};

/** One labelled fact in "About this company". */
const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="min-w-0 break-words text-sm text-foreground">{children}</dd>
  </div>
);

const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>
);

const NOT_SET = <span className="text-muted-foreground">—</span>;

export const CrmCompanyDetailPage: React.FC = () => {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [openRecord, setOpenRecord] = useState<{ id: string; workspaceId: string | null } | null>(null);
  useStayInWorkspace(openRecord?.id, openRecord?.workspaceId, '/crm/companies');
  const { user } = useAuth();
  const { organization, isAdmin } = useOrganization();
  const orgId = organization?.organizationId ?? null;
  const { format: money } = useCrmCurrency();
  const { formatDeal, formatDealConverted, formatTotal } = useDealMoney();
  const { items: stages } = useCrmDealStages();
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const [company, setCompany] = useState<CrmCompany | null>(null);
  const [contacts, setContacts] = useState<CrmContact[]>([]);
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [activities, setActivities] = useState<CrmActivity[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [notes, setNotes] = useState<CrmNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [tab, setTab] = useState('overview');
  // What the owner closed for this person (Team page, "Pages"): those buttons, tabs and windows are not shown.
  const partOpen = usePartOpen();
  const can = {
    call: partOpen('crm_lead_calls'), email: partOpen('crm_lead_email'), accounts: partOpen('crm_lead_accounts'),
    agreements: partOpen('crm_lead_agreements'), invoices: partOpen('crm_lead_invoices'), notes: partOpen('crm_lead_notes'),
    delete: partOpen('action_delete'),
  };
  const [showEdit, setShowEdit] = useState(false);
  // Ringing the company from the browser: owners and admins, once a phone provider is set up.
  const calling = useCalling();
  // The Activity tab a page at a time, and one day when a day is chosen.
  // The notes a page at a time, with a day to choose, like the activity.
  const pagedNotes = usePagedList(notes, { key: id ?? '', at: (note) => note.createdAt });
  const feed = useActivityPages(activities, {
    key: id ?? '',
    batch: ACTIVITY_BATCH,
    fetch: (o) => (orgId && id ? listActivities(orgId, { companyId: id, ...o }) : Promise.resolve([])),
  });
  const [showCall, setShowCall] = useState(false);
  /** The window that writes an email to the company's own address, sent from the app. */
  const [writingEmail, setWritingEmail] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [noteBody, setNoteBody] = useState('');
  const [followUpTitle, setFollowUpTitle] = useState('');
  const [followUpDue, setFollowUpDue] = useState('');
  const [showAllLeads, setShowAllLeads] = useState(false);
  const [showAllDeals, setShowAllDeals] = useState(false);
  const [busy, setBusy] = useState(false);

  /** Saves one fact changed in the left panel. The panel shows the new value at once. */
  const saveFact = async (patch: UpdateCompanyInput) => {
    if (!id) return;
    setCompany(await updateCompany(id, patch));
  };

  const refresh = React.useCallback(async () => {
    if (!id || !orgId) return;
    try {
      const c = await getCompany(id);
      if (!c) { setNotFound(true); return; }
      setCompany(c);
      setOpenRecord({ id: c.id, workspaceId: c.workspaceId });
      const [contactRows, dealRows, actRows, taskRows, noteRows] = await Promise.all([
        listContacts(orgId, { companyId: id }),
        listDeals(orgId, { companyId: id }),
        listActivities(orgId, { companyId: id, limit: ACTIVITY_BATCH }),
        listTasks(orgId, { companyId: id }),
        listNotes(orgId, { companyId: id }),
      ]);
      setContacts(contactRows);
      setDeals(dealRows);
      setActivities(actRows);
      setTasks(taskRows);
      setNotes(noteRows);
    } catch (err) {
      toast.error(publicMessage(err, 'Could not load the company'));
    } finally {
      setLoading(false);
    }
  }, [id, orgId]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!orgId || !id) return;
    const channel = liveChannel(`crm-company-detail-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_notes', filter: `company_id=eq.${id}` }, () => void refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_activities', filter: `company_id=eq.${id}` }, () => void refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_deals', filter: `company_id=eq.${id}` }, () => void refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_tasks', filter: `company_id=eq.${id}` }, () => void refresh())
      .subscribe();
    return () => { channel.unsubscribe(); };
  }, [orgId, id, refresh]);

  /** Totals are in the company currency, whatever currency each deal is in. */
  const dealSummary = useMemo(() => companyDealSummary(deals), [deals]);
  // Money is added up one currency at a time: "£12,000 + $20,000".
  const openDealsValue = useMemo(() => formatTotal(deals.filter((d) => d.status === 'open')), [deals, formatTotal]);
  const wonDealsValue = useMemo(() => formatTotal(deals.filter((d) => d.status === 'won')), [deals, formatTotal]);
  const stageName = useMemo(() => new Map(stages.map((s) => [s.id, s.name])), [stages]);

  const openTasks = useMemo(
    () => tasks
      .filter((t) => t.status !== 'completed')
      .sort((a, b) => (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity)),
    [tasks],
  );

  const handleAddNote = async () => {
    if (!orgId || !noteBody.trim()) return;
    setBusy(true);
    try {
      await createNote(
        { organizationId: orgId, workspaceId: company?.workspaceId ?? null, body: noteBody.trim(), companyId: id },
        user?.userId ?? null,
      );
      toast.success('Note added');
      setNoteBody('');
      await refresh();
    } catch (err) {
      toast.error(publicMessage(err, 'Could not save the note'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddFollowUp = async () => {
    if (!orgId || !user || !company?.workspaceId || !followUpTitle.trim()) return;
    setBusy(true);
    try {
      await createTask(
        {
          organizationId: orgId,
          workspaceId: company.workspaceId,
          projectId: null,
          title: followUpTitle.trim(),
          dueDate: followUpDue ? new Date(`${followUpDue}T09:00:00`).toISOString() : null,
          companyId: id,
          assignedTo: user.userId,
        },
        user.userId,
        { actorId: user.userId },
      );
      toast.success('Follow-up added');
      setFollowUpTitle('');
      setFollowUpDue('');
      await refresh();
    } catch (err) {
      toast.error(publicMessage(err, 'Could not add the follow-up'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await deleteCompany(id);
      toast.success('Company deleted');
      navigate('/crm/companies');
    } catch (err) {
      toast.error(publicMessage(err, 'Could not delete the company'));
      setBusy(false);
    }
  };

  const writeNote = () => {
    setTab('notes');
    // The notes tab mounts on the next frame.
    requestAnimationFrame(() => noteRef.current?.focus());
  };

  if (loading) return (
    <main className="flex flex-1 items-center justify-center bg-background">
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading company" />
    </main>
  );

  if (notFound || !company) return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 bg-background px-4 py-12 text-center">
      <p className="text-sm font-medium">Company not found.</p>
      <Button asChild variant="outline">
        <Link to="/crm/companies"><ChevronLeft aria-hidden />Back to companies</Link>
      </Button>
    </main>
  );

  const relationship = companyRelationship(company, { wonDeals: dealSummary.won, openDeals: dealSummary.open });
  const domain = companyDomain(company.website);
  const siteHref = websiteHref(company.website);
  const linkedinHref = websiteHref(company.linkedinUrl);
  const addressLines = companyAddressLines(company);
  const customFields = Object.entries(company.customFields ?? {});
  const owner = (organization?.members ?? []).find((m) => m.userId === company.ownerId);
  const ownerLabel = !company.ownerId
    ? null
    : company.ownerId === user?.userId ? 'You' : owner?.displayName ?? 'Former teammate';
  const lastActivity = activities[0]?.createdAt ?? null;
  const today = startOfToday();
  const shownLeads = showAllLeads ? contacts : contacts.slice(0, SHORT_LIST);
  const shownDeals = showAllDeals ? deals : deals.slice(0, SHORT_LIST);

  const timeline = (rows: CrmActivity[]) => rows.map((a) => (
    <div key={a.id} className={ROW}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="text-sm font-medium text-foreground">{ACTIVITY_LABEL[a.type] ?? a.type}</p>
        <time className="text-xs tabular-nums text-muted-foreground" dateTime={a.createdAt.toISOString()}>
          {dateTime(a.createdAt)}
        </time>
      </div>
      {a.description && <p className="mt-0.5 whitespace-pre-line break-words text-sm text-muted-foreground">{a.description}</p>}
      {calling.mayListen && recordedCallId(a) && <CallRecording callId={recordedCallId(a) as string} />}
    </div>
  ));

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-background">
      <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
        <div className="flex flex-col gap-3">
          <Button variant="ghost" size="sm" asChild className="-ml-2.5 self-start text-muted-foreground">
            <Link to="/crm/companies"><ChevronLeft aria-hidden />Companies</Link>
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
              <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-secondary text-lg font-semibold text-muted-foreground">
                {company.name.trim().charAt(0).toUpperCase() || '?'}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground">{company.name}</h1>
                  <StatusPill
                    tone={relationship.tone}
                    title={relationship.chosen ? undefined : 'Worked out from this company’s deals'}
                  >
                    {relationship.label}
                  </StatusPill>
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                  {domain && siteHref && (
                    <a href={siteHref} target="_blank" rel="noopener noreferrer" className="hover:text-foreground hover:underline">
                      {domain}
                    </a>
                  )}
                  {[company.industry, [company.city, company.country].filter(Boolean).join(', ')]
                    .filter(Boolean)
                    .map((part) => <span key={part}>{domain ? '· ' : ''}{part}</span>)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {can.notes && <Button variant="outline" onClick={writeNote}><StickyNote aria-hidden />Note</Button>}
              {/* Written and sent here, from the CRM's own mailbox. Without a workspace it is handed to the device's mail program. */}
              {can.email && company.email && (company.workspaceId ? (
                <Button variant="outline" onClick={() => setWritingEmail(true)}><Mail aria-hidden />Email</Button>
              ) : (
                <Button variant="outline" asChild>
                  <a href={`mailto:${company.email}`}><Mail aria-hidden />Email</a>
                </Button>
              ))}
              {can.call && company.phone && (calling.inApp ? (
                <Button variant="outline" onClick={() => setShowCall(true)}><Phone aria-hidden />Call</Button>
              ) : (
                <Button variant="outline" asChild>
                  <a href={`tel:${company.phone}`}><Phone aria-hidden />Call</a>
                </Button>
              ))}
              <Button onClick={() => setShowEdit(true)}><Pencil aria-hidden />Edit</Button>
              {can.delete && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon" variant="outline" aria-label="More actions"><MoreHorizontal /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setShowDelete(true)}>
                      Delete company
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
        </div>

        {/* A buying signal about this company (it is hiring), when there is one. */}
        <SignalLine workspaceId={company.workspaceId} companyId={company.id} />

        <div className="grid items-start gap-6 lg:grid-cols-[19rem_minmax(0,1fr)] 2xl:grid-cols-[19rem_minmax(0,1fr)_23rem]">
          {/* LEFT: what is known about the company */}
          <Card title="About this company">
            <dl className="flex flex-col gap-3.5 px-4 py-4">
              <EditableFact label="Website" kind="url" value={company.website ?? ''} placeholder="example.com" onSave={(v) => saveFact({ website: v })}>
                {domain && siteHref
                  ? <a href={siteHref} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{domain}</a>
                  : NOT_SET}
              </EditableFact>
              <EditableFact label="Industry" value={company.industry ?? ''} onSave={(v) => saveFact({ industry: v })}>{company.industry ?? NOT_SET}</EditableFact>
              <Fact label="Type">
                {relationship.label}
                {!relationship.chosen && <span className="text-muted-foreground"> (from the deals)</span>}
              </Fact>
              <Fact label="Company owner">{ownerLabel ?? NOT_SET}</Fact>
              <EditableFact label="Phone" kind="tel" value={company.phone ?? ''} onSave={(v) => saveFact({ phone: v })}>
                {company.phone
                  ? <a href={`tel:${company.phone}`} className="tabular-nums hover:underline">{company.phone}</a>
                  : NOT_SET}
                <RecordPhoneCheck
                  kind="company" id={company.id} workspaceId={company.workspaceId} phone={company.phone} check={company.phoneCheck}
                  onChecked={(r) => setCompany((c) => (c ? { ...c, phoneCheck: r.phone ?? c.phoneCheck } : c))}
                />
              </EditableFact>
              <EditableFact label="Email" kind="email" value={company.email ?? ''} onSave={(v) => saveFact({ email: v })}>
                {company.email
                  ? (can.email && company.workspaceId
                    ? <button type="button" onClick={() => setWritingEmail(true)} className="break-all text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title="Write an email to this address">{company.email}</button>
                    : <a href={`mailto:${company.email}`} className="hover:underline">{company.email}</a>)
                  : NOT_SET}
                <RecordEmailCheck
                  kind="company" id={company.id} workspaceId={company.workspaceId} email={company.email} check={company.emailCheck} auto
                  onChecked={(r) => setCompany((c) => (c ? { ...c, emailCheck: r.email ?? c.emailCheck } : c))}
                />
              </EditableFact>
              <EditableFact label="LinkedIn" kind="url" value={company.linkedinUrl ?? ''} placeholder="linkedin.com/company/…" onSave={(v) => saveFact({ linkedinUrl: v })}>
                {linkedinHref ? (
                  <a href={linkedinHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline">
                    <Linkedin className="h-3.5 w-3.5" aria-hidden />Company page
                  </a>
                ) : NOT_SET}
              </EditableFact>
              <div className="group flex flex-col gap-0.5">
                <dt className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  Address
                  {/* An address is several lines (street, city, postcode, country): it is changed in the full form. */}
                  <Button
                    variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground opacity-70 hover:opacity-100 focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100"
                    aria-label="Edit address" onClick={() => setShowEdit(true)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </dt>
                <dd className="min-w-0 break-words text-sm text-foreground">
                  {addressLines.length > 0
                    ? addressLines.map((line) => <span key={line} className="block">{line}</span>)
                    : NOT_SET}
                </dd>
              </div>
              <EditableFact label="Employees" value={company.companySize ?? ''} placeholder="11-50" onSave={(v) => saveFact({ companySize: v })}>{company.companySize ?? NOT_SET}</EditableFact>
              <EditableFact
                label="Annual revenue" kind="number" value={company.annualRevenue != null ? String(company.annualRevenue) : ''} placeholder="250000"
                onSave={(v) => saveFact({ annualRevenue: v === null ? null : Number(v) })}
              >
                {company.annualRevenue != null ? <span className="tabular-nums">{money(company.annualRevenue)}</span> : NOT_SET}
              </EditableFact>
              <Fact label="Added">{format(company.createdAt, 'd MMM yyyy')}</Fact>
              <Fact label="Last activity">
                {lastActivity ? formatDistanceToNow(lastActivity, { addSuffix: true }) : NOT_SET}
              </Fact>
            </dl>
            {company.notes && (
              <div className="border-t border-border px-4 py-3">
                <p className="mb-1 text-xs text-muted-foreground">About</p>
                <p className="whitespace-pre-wrap break-words text-sm">{company.notes}</p>
              </div>
            )}
            {customFields.length > 0 && (
              <dl className="flex flex-col gap-3 border-t border-border px-4 py-3">
                {customFields.map(([key, value]) => (
                  <Fact key={key} label={key.replace(/_/g, ' ').replace(/^./, (ch) => ch.toUpperCase())}>
                    <SmartFieldValue name={key.replace(/_/g, ' ')} value={String(value ?? '')} />
                  </Fact>
                ))}
              </dl>
            )}
          </Card>

          {/* MIDDLE: the story so far */}
          <Tabs value={tab} onValueChange={setTab} className="flex min-w-0 flex-col gap-4">
            <TabsList className="self-start">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="activity">Activity <span className="ml-1.5 tabular-nums text-muted-foreground">{feed.count}</span></TabsTrigger>
              {can.notes && <TabsTrigger value="notes">Notes <span className="ml-1.5 tabular-nums text-muted-foreground">{notes.length}</span></TabsTrigger>}
              {can.accounts && <TabsTrigger value="account">Account</TabsTrigger>}
              {/* Who edited the company, and what they changed: for the owner and admins. */}
              {isAdmin && <TabsTrigger value="edits">Edits</TabsTrigger>}
            </TabsList>

            <TabsContent value="overview" className="mt-0 flex flex-col gap-6">
              <StatStrip
                items={[
                  { label: 'Open pipeline', value: openDealsValue, note: plural(dealSummary.open, 'open deal', 'open deals') },
                  { label: 'Won', value: wonDealsValue, note: plural(dealSummary.won, 'won deal', 'won deals') },
                  { label: 'Leads', value: contacts.length, note: 'People at this company' },
                  {
                    label: 'Projects',
                    value: dealSummary.projects,
                    note: dealSummary.awaitingHandoff > 0
                      ? `${plural(dealSummary.awaitingHandoff, 'won deal', 'won deals')} not handed off yet`
                      : 'Started from these deals',
                  },
                ]}
              />

              <Card title="Next follow-ups" count={openTasks.length}>
                {openTasks.length === 0
                  ? <Empty>Nothing to follow up. Add one on the right.</Empty>
                  : openTasks.slice(0, 3).map((t) => {
                    const overdue = t.dueDate != null && t.dueDate.getTime() < today;
                    return (
                      <div key={t.id} className={cn(ROW, 'flex min-h-12 items-center justify-between gap-3')}>
                        <p className="min-w-0 truncate text-sm font-medium">{t.title}</p>
                        {t.dueDate
                          ? <StatusPill tone={overdue ? 'danger' : 'neutral'}>{overdue ? 'Overdue · ' : ''}{format(t.dueDate, 'd MMM')}</StatusPill>
                          : <span className="text-xs text-muted-foreground">No date</span>}
                      </div>
                    );
                  })}
              </Card>

              <Card
                title="Latest activity"
                action={activities.length > 5 && (
                  <Button variant="ghost" size="sm" onClick={() => setTab('activity')}>See all</Button>
                )}
              >
                {activities.length === 0
                  ? <Empty>Nothing has happened with this company yet.</Empty>
                  : timeline(activities.slice(0, 5))}
              </Card>
            </TabsContent>

            {isAdmin && (
              <TabsContent value="edits" className="mt-0">
                <RecordEdits organizationId={orgId ?? ''} recordId={company.id} what="company" />
              </TabsContent>
            )}

            <TabsContent value="activity" className="mt-0">
              <Card title="Activity" count={feed.count}>
                {!feed.any && !feed.day
                  ? <Empty>Nothing has happened with this company yet.</Empty>
                  : <ActivityPaged pages={feed}>{timeline(feed.shown)}</ActivityPaged>}
              </Card>
            </TabsContent>

            {can.notes && <TabsContent value="notes" className="mt-0">
              <Card title="Notes" count={notes.length}>
                <div className="flex flex-col gap-2 px-4 py-3">
                  <Textarea
                    ref={noteRef}
                    rows={3}
                    value={noteBody}
                    onChange={(e) => setNoteBody(e.target.value)}
                    placeholder="What did you learn or agree?"
                    aria-label="New note"
                    disabled={busy}
                  />
                  <div className="flex justify-end">
                    <Button onClick={handleAddNote} disabled={busy || !noteBody.trim()}>
                      {busy && <Loader2 className="animate-spin" aria-hidden />}Save note
                    </Button>
                  </div>
                </div>
                {notes.length > 0 && (
                  <div className="border-t border-border">
                    <ActivityPaged pages={pagedNotes} what={NOTE_WORDS}>
                      {pagedNotes.shown.map((n) => (
                        <div key={n.id} className={ROW}>
                          <p className="whitespace-pre-wrap break-words text-sm">{n.body}</p>
                          <p className="mt-1 text-xs tabular-nums text-muted-foreground">{dateTime(n.createdAt)}</p>
                        </div>
                      ))}
                    </ActivityPaged>
                  </div>
                )}
              </Card>
            </TabsContent>}

            {/* What they have been invoiced, what they have paid and what is outstanding. */}
            {can.accounts && <TabsContent value="account" className="mt-0">
              <div className="flex flex-col gap-4">
                <CompanyAccountPanel companyId={company.id} />
                {/* Retainers and one-off fees agreed with this company, month by month. */}
                <BillingPlansPanel companyId={company.id} companyName={company.name} />
              </div>
            </TabsContent>}
          </Tabs>

          {/* RIGHT: what is linked to the company */}
          <div className="flex min-w-0 flex-col gap-6 lg:col-start-2 2xl:col-start-3">
            <Card
              title="Leads"
              count={contacts.length}
              action={<Button variant="ghost" size="sm" asChild><Link to="/crm/contacts"><Plus aria-hidden />Add</Link></Button>}
            >
              {contacts.length === 0 ? <Empty>No leads at this company yet.</Empty> : shownLeads.map((c) => {
                const step = LEAD_STEPS[leadStep(c)];
                return (
                  <Link
                    key={c.id}
                    to={`/crm/contacts/${c.id}`}
                    className={cn(ROW, 'flex min-h-12 items-center gap-3 transition-colors hover:bg-muted/40')}
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
                      <User className="h-4 w-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{leadName(c)}</p>
                      <p className="truncate text-xs text-muted-foreground">{c.jobTitle ?? c.email ?? '—'}</p>
                    </div>
                    <StatusPill tone={step.tone}>{step.label}</StatusPill>
                  </Link>
                );
              })}
              {contacts.length > SHORT_LIST && (
                <div className="border-t border-border/60 px-2 py-1.5">
                  <Button variant="ghost" size="sm" onClick={() => setShowAllLeads((v) => !v)}>
                    {showAllLeads ? 'Show fewer' : `Show all ${contacts.length} leads`}
                  </Button>
                </div>
              )}
            </Card>

            <Card
              title="Deals"
              count={deals.length}
              action={<Button variant="ghost" size="sm" asChild><Link to="/crm/deals"><Plus aria-hidden />Add</Link></Button>}
            >
              {deals.length === 0 ? (
                <div className="flex flex-col items-center gap-1 px-4 py-6 text-center">
                  <Handshake className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
                  <p className="text-sm text-muted-foreground">No deals with this company yet.</p>
                </div>
              ) : shownDeals.map((d) => {
                const pill = dealStatusPill(d);
                const handoff = dealHandoffState(d);
                const converted = formatDealConverted(d);
                return (
                  <div key={d.id} className={cn(ROW, 'flex flex-col gap-1')}>
                    <div className="flex items-baseline justify-between gap-3">
                      <Link to={`/crm/deals/${d.id}`} className="min-w-0 truncate text-sm font-medium text-foreground hover:underline">
                        {d.name}
                      </Link>
                      <span className="shrink-0 text-sm font-medium tabular-nums">{formatDeal(d)}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <StatusPill tone={pill.tone}>
                          {d.status === 'open' ? stageName.get(d.stageId) ?? pill.label : pill.label}
                        </StatusPill>
                        {handoff === 'project' && (
                          <Link to={`/project/${d.projectId}`} className="text-xs text-primary hover:underline">Open project</Link>
                        )}
                        {handoff === 'awaiting' && <StatusPill tone="warning">Not handed off yet</StatusPill>}
                      </span>
                      {converted && <span className="text-xs tabular-nums text-muted-foreground">{converted}</span>}
                    </div>
                  </div>
                );
              })}
              {deals.length > SHORT_LIST && (
                <div className="border-t border-border/60 px-2 py-1.5">
                  <Button variant="ghost" size="sm" onClick={() => setShowAllDeals((v) => !v)}>
                    {showAllDeals ? 'Show fewer' : `Show all ${deals.length} deals`}
                  </Button>
                </div>
              )}
            </Card>

            {can.agreements && <AgreementsPanel companyId={company.id} />}
            {can.invoices && <InvoicesPanel companyId={company.id} />}

            <Card title="Follow-ups" count={openTasks.length}>
              <form
                className="flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-3"
                onSubmit={(e) => { e.preventDefault(); void handleAddFollowUp(); }}
              >
                <Input
                  value={followUpTitle}
                  onChange={(e) => setFollowUpTitle(e.target.value)}
                  placeholder="Call back, send the quote…"
                  aria-label="New follow-up"
                  className="min-w-40 flex-1"
                  disabled={busy}
                />
                <Input
                  type="date"
                  value={followUpDue}
                  onChange={(e) => setFollowUpDue(e.target.value)}
                  aria-label="Due date"
                  className="w-36"
                  disabled={busy}
                />
                <Button type="submit" variant="outline" disabled={busy || !followUpTitle.trim()}>Add</Button>
              </form>
              {openTasks.length === 0 ? <Empty>No open follow-ups.</Empty> : openTasks.slice(0, SHORT_LIST).map((t) => {
                const overdue = t.dueDate != null && t.dueDate.getTime() < today;
                return (
                  <div key={t.id} className={cn(ROW, 'flex min-h-11 items-center justify-between gap-3')}>
                    <p className="min-w-0 truncate text-sm">{t.title}</p>
                    <span className={cn('shrink-0 text-xs tabular-nums', overdue ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                      {t.dueDate ? format(t.dueDate, 'd MMM') : 'No date'}
                    </span>
                  </div>
                );
              })}
              {tasks.length > 0 && (
                <div className="border-t border-border/60 px-2 py-1.5">
                  <Button variant="ghost" size="sm" asChild><Link to="/crm/tasks">Open follow-ups</Link></Button>
                </div>
              )}
            </Card>
          </div>
        </div>
      </div>

      <CompanyFormDialog open={showEdit} onOpenChange={setShowEdit} company={company} onSaved={refresh} />

      {company.phone && (
        <CallDialog
          open={showCall}
          onOpenChange={setShowCall}
          name={company.name}
          phone={company.phone}
          target={{ companyId: company.id }}
          setup={calling.setup}
          onLogged={() => void refresh()}
        />
      )}

      {company.email && company.workspaceId && (
        <LeadEmailDialog
          open={writingEmail} onOpenChange={setWritingEmail} workspaceId={company.workspaceId} to="company"
          lead={{ id: company.id, name: company.name, email: company.email }} onSent={() => void refresh()}
        />
      )}

      <AlertDialog open={showDelete} onOpenChange={setShowDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {company.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its leads and deals stay, but lose the link to this company. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={busy} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
};

export default CrmCompanyDetailPage;
