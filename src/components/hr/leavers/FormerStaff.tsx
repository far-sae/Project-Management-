import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ExternalLink, FolderOpen, Loader2, Receipt, Clock, UserMinus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StatusPill } from '@/components/common/StatusPill';
import { EmptyBox, ErrorBox, LoadingBox } from '@/components/myHr/MyHrBits';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';
import { NameSearch, NOBODY_FOUND, nameMatches } from '@/components/common/NameSearch';
import { formatYmd, HR_PAGE_SIZE, TABLE_BOX, TABLE_HEAD_ROW, TABLE_ROW } from '@/components/hr/leave/leaveView';
import { useFormatMoney } from '@/hooks/useFormatMoney';
import { publicMessage } from '@/lib/publicError';
import { hoursText, openInNewTab, shiftSeconds } from '@/lib/hrSelf';
import { listPayslipsOf, type HrLeaver, type PastPayslip } from '@/services/supabase/hrLeavers';
import { listMyDocuments, listMyShifts, type MyShift } from '@/services/supabase/myHr';
import { getEmployeeDocumentUrl, type EmployeeDocument } from '@/services/supabase/hrDocuments';

/** A day as people read it, or a dash. */
const day = (ymd: string | null | undefined) => {
  if (!ymd) return '—';
  try {
    return formatYmd(ymd.slice(0, 10));
  } catch {
    return '—';
  }
};

const PAGE_WORDS = { pagesLabel: 'Pages of former staff', nothingOn: (on: string) => `Nobody left on ${on}.` };
const PAYSLIP_WORDS = { pagesLabel: 'Pages of payslips', nothingOn: (on: string) => `No pay period ended on ${on}.` };
const HOURS_WORDS = { pagesLabel: 'Pages of hours', nothingOn: (on: string) => `No shift on ${on}.` };
const DOCUMENT_WORDS = { pagesLabel: 'Pages of documents', nothingOn: (on: string) => `No document was added on ${on}.` };

/**
 * The people who left, with their last day. "Open" shows their payslips, hours
 * and documents. Newest last day first, a page at a time, with a day to choose.
 */
export const FormerStaffList: React.FC<{
  leavers: HrLeaver[];
  loading: boolean;
  onOpen: (leaver: HrLeaver) => void;
  /** Whose list it is (the organization): another one starts again at page 1 with no day chosen. */
  pagesKey?: string;
}> = ({ leavers, loading, onOpen, pagesKey = '' }) => {
  const [query, setQuery] = useState('');
  const sorted = useMemo(
    () => [...leavers].filter((l) => nameMatches(query, l.displayName, l.email)).sort((a, b) => b.leftOn.localeCompare(a.leftOn)),
    [leavers, query],
  );
  const pages = usePagedList(sorted, { key: `${pagesKey}|${query}`, at: (l) => parseISO(l.leftOn.slice(0, 10)), size: HR_PAGE_SIZE });
  if (loading) return <LoadingBox label="Loading former staff" />;
  if (leavers.length === 0) {
    return <EmptyBox icon={UserMinus} title="Nobody has left yet." note="When someone leaves, use “Has left” on their row. They show here with their last day." />;
  }
  return (
    <div className={TABLE_BOX}>
      <div className="border-b border-border/60 px-4 py-2">
        <NameSearch value={query} onChange={setQuery} />
      </div>
      {sorted.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">{NOBODY_FOUND}</p>
      ) : (
      <ActivityPaged pages={pages} what={PAGE_WORDS}>
      <div className="overflow-x-auto">
        <table aria-label="Former staff" className="w-full min-w-[720px] text-left text-sm">
          <thead>
            <tr className={TABLE_HEAD_ROW}>
              <th scope="col" className="px-4 font-medium">Person</th>
              <th scope="col" className="px-4 font-medium">Job title</th>
              <th scope="col" className="px-4 font-medium">Last day</th>
              <th scope="col" className="px-4 font-medium">Note</th>
              <th scope="col" className="px-4 text-right font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {pages.shown.map((l) => (
              <tr key={l.id} className={TABLE_ROW}>
                <td className="max-w-[16rem] px-4 py-2">
                  <p className="truncate font-medium text-foreground" title={l.displayName}>{l.displayName}</p>
                  {l.email && <p className="truncate text-xs text-muted-foreground" title={l.email}>{l.email}</p>}
                </td>
                <td className="max-w-[12rem] truncate px-4">{l.jobTitle ?? '—'}</td>
                <td className="whitespace-nowrap px-4 tabular-nums">{day(l.leftOn)}</td>
                <td className="max-w-[16rem] truncate px-4 text-muted-foreground" title={l.note ?? undefined}>{l.note ?? '—'}</td>
                <td className="whitespace-nowrap px-4 text-right">
                  <Button size="sm" variant="outline" onClick={() => onOpen(l)} aria-label={`Open ${l.displayName}`}>
                    Open
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </ActivityPaged>
      )}
    </div>
  );
};

/** Loads a list once, with a plain message and Retry when it cannot. */
function useList<T>(load: () => Promise<T[]>, failText: string) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await load());
      setError(null);
    } catch (e) {
      setError(publicMessage(e, failText));
    } finally {
      setLoading(false);
    }
  }, [load, failText]);
  useEffect(() => { void run(); }, [run]);
  return { items, loading, error, retry: () => void run() };
}

const PayslipsPart: React.FC<{ organizationId: string; userId: string }> = ({ organizationId, userId }) => {
  const fmt = useFormatMoney();
  const load = useCallback(() => listPayslipsOf(organizationId, userId), [organizationId, userId]);
  const { items, loading, error, retry } = useList<PastPayslip>(load, 'Could not load the payslips.');
  const newest = useMemo(() => [...items].sort((a, b) => (b.periodEnd ?? '').localeCompare(a.periodEnd ?? '')), [items]);
  const pages = usePagedList(newest, { key: `${organizationId}|${userId}`, at: (p) => parseISO((p.periodEnd ?? '1970-01-01').slice(0, 10)), size: HR_PAGE_SIZE });
  if (loading) return <LoadingBox label="Loading payslips" />;
  if (error) return <ErrorBox message={error} onRetry={retry} />;
  if (items.length === 0) return <EmptyBox icon={Receipt} title="No payslips." note="Only pay runs that were finalised or paid show here." />;
  return (
    <div className={TABLE_BOX}>
      <ActivityPaged pages={pages} what={PAYSLIP_WORDS} futureDays>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className={TABLE_HEAD_ROW}>
            <th scope="col" className="px-4 font-medium">Period</th>
            <th scope="col" className="px-4 font-medium">Status</th>
            <th scope="col" className="px-4 text-right font-medium">Net pay</th>
          </tr>
        </thead>
        <tbody>
          {pages.shown.map((p) => (
            <tr key={p.itemId} className={TABLE_ROW}>
              <td className="whitespace-nowrap px-4 tabular-nums">{day(p.periodStart)} – {day(p.periodEnd)}</td>
              <td className="px-4">
                <StatusPill tone={p.status === 'paid' ? 'success' : 'muted'}>{p.status === 'paid' ? 'Paid' : 'Finalised'}</StatusPill>
              </td>
              <td className="whitespace-nowrap px-4 text-right tabular-nums">{fmt(p.netPay, p.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </ActivityPaged>
      <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">The full payslips are in Payroll, under each pay run.</p>
    </div>
  );
};

/** Every shift since the start: the list reads from this day on. */
const SINCE_EVER = new Date(2000, 0, 1);

const HoursPart: React.FC<{ organizationId: string; userId: string }> = ({ organizationId, userId }) => {
  const load = useCallback(() => listMyShifts(organizationId, userId, SINCE_EVER), [organizationId, userId]);
  const { items, loading, error, retry } = useList<MyShift>(load, 'Could not load the hours.');
  const newest = useMemo(() => [...items].sort((a, b) => b.clockedInAt.getTime() - a.clockedInAt.getTime()), [items]);
  const pages = usePagedList(newest, { key: `${organizationId}|${userId}`, at: (s) => s.clockedInAt, size: HR_PAGE_SIZE });
  if (loading) return <LoadingBox label="Loading hours" />;
  if (error) return <ErrorBox message={error} onRetry={retry} />;
  if (items.length === 0) return <EmptyBox icon={Clock} title="No hours." />;
  const now = new Date();
  const total = items.reduce((sum, s) => sum + shiftSeconds(s, now), 0);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">{hoursText(total)} in total</p>
      <div className={TABLE_BOX}>
        <ActivityPaged pages={pages} what={HOURS_WORDS}>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className={TABLE_HEAD_ROW}>
              <th scope="col" className="px-4 font-medium">Day</th>
              <th scope="col" className="px-4 font-medium">Time</th>
              <th scope="col" className="px-4 text-right font-medium">Hours</th>
            </tr>
          </thead>
          <tbody>
            {pages.shown.map((s) => (
              <tr key={s.entryId} className={TABLE_ROW}>
                <td className="whitespace-nowrap px-4 tabular-nums">{format(s.clockedInAt, 'EEE d MMM yyyy')}</td>
                <td className="whitespace-nowrap px-4 tabular-nums">
                  {format(s.clockedInAt, 'HH:mm')} – {s.clockedOutAt ? format(s.clockedOutAt, 'HH:mm') : '—'}
                </td>
                <td className="whitespace-nowrap px-4 text-right tabular-nums">{hoursText(shiftSeconds(s, now))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </ActivityPaged>
      </div>
    </div>
  );
};

const DocumentsPart: React.FC<{ organizationId: string; userId: string }> = ({ organizationId, userId }) => {
  const load = useCallback(() => listMyDocuments(organizationId, userId), [organizationId, userId]);
  const { items, loading, error, retry } = useList<EmployeeDocument>(load, 'Could not load the documents.');
  const [opening, setOpening] = useState<string | null>(null);
  const newest = useMemo(() => [...items].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()), [items]);
  const pages = usePagedList(newest, { key: `${organizationId}|${userId}`, at: (d) => d.createdAt, size: HR_PAGE_SIZE });
  const open = async (doc: EmployeeDocument) => {
    setOpening(doc.id);
    try {
      await openInNewTab(() => getEmployeeDocumentUrl(doc.filePath));
    } catch (e) {
      toast.error(publicMessage(e, 'The file could not be opened. Please try again.'));
    } finally {
      setOpening(null);
    }
  };
  if (loading) return <LoadingBox label="Loading documents" />;
  if (error) return <ErrorBox message={error} onRetry={retry} />;
  if (items.length === 0) return <EmptyBox icon={FolderOpen} title="No documents." />;
  return (
    <div className={TABLE_BOX}>
      <ActivityPaged pages={pages} what={DOCUMENT_WORDS}>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className={TABLE_HEAD_ROW}>
            <th scope="col" className="px-4 font-medium">Document</th>
            <th scope="col" className="px-4 font-medium">Added</th>
            <th scope="col" className="px-4 text-right font-medium"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {pages.shown.map((d) => (
            <tr key={d.id} className={TABLE_ROW}>
              <td className="max-w-[18rem] px-4 py-2">
                <p className="truncate font-medium" title={d.title}>{d.title}</p>
                <p className="truncate text-xs text-muted-foreground" title={d.fileName}>{d.fileName}</p>
              </td>
              <td className="whitespace-nowrap px-4 tabular-nums">{format(d.createdAt, 'd MMM yyyy')}</td>
              <td className="whitespace-nowrap px-4 text-right">
                <Button size="sm" variant="outline" disabled={opening === d.id} onClick={() => void open(d)} aria-label={`Open ${d.title}`}>
                  {opening === d.id ? <Loader2 className="animate-spin" aria-hidden /> : <ExternalLink aria-hidden />}
                  Open
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </ActivityPaged>
    </div>
  );
};

interface FormerStaffRecordProps {
  leaver: HrLeaver | null;
  organizationId: string;
  /** Payslips are shown only to somebody who may see pay. */
  withPay: boolean;
  onOpenChange: (open: boolean) => void;
}

/** One former member: their payslips, hours and documents, as they were kept. */
export const FormerStaffRecord: React.FC<FormerStaffRecordProps> = ({ leaver, organizationId, withPay, onOpenChange }) => {
  const [tab, setTab] = useState(withPay ? 'payslips' : 'hours');
  const leaverId = leaver?.id ?? null;
  useEffect(() => {
    if (leaverId) setTab(withPay ? 'payslips' : 'hours');
  }, [leaverId, withPay]);

  return (
    <Dialog open={leaver !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{leaver?.displayName}</DialogTitle>
          <DialogDescription>
            Left on {day(leaver?.leftOn)}{leaver?.jobTitle ? ` · ${leaver.jobTitle}` : ''}. Kept as they were.
          </DialogDescription>
        </DialogHeader>
        {leaver && (
          <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-4">
            <TabsList className="self-start">
              {withPay && <TabsTrigger value="payslips">Payslips</TabsTrigger>}
              <TabsTrigger value="hours">Hours</TabsTrigger>
              <TabsTrigger value="documents">Documents</TabsTrigger>
            </TabsList>
            {withPay && (
              <TabsContent value="payslips" className="mt-0">
                <PayslipsPart organizationId={organizationId} userId={leaver.userId} />
              </TabsContent>
            )}
            <TabsContent value="hours" className="mt-0">
              <HoursPart organizationId={organizationId} userId={leaver.userId} />
            </TabsContent>
            <TabsContent value="documents" className="mt-0">
              <DocumentsPart organizationId={organizationId} userId={leaver.userId} />
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
};
