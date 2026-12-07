import React, { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { ExternalLink, FolderOpen, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/common/StatusPill';
import { publicMessage } from '@/lib/publicError';
import { openInNewTab } from '@/lib/hrSelf';
import { todayYmd } from '@/lib/leave';
import { DOCUMENT_CATEGORY_LABEL, getEmployeeDocumentUrl, type EmployeeDocument } from '@/services/supabase/hrDocuments';
import { listMyDocuments } from '@/services/supabase/myHr';
import { documentExpiry } from '@/components/hr/documents/documentHelpers';
import { formatYmd, TABLE_BOX, TABLE_HEAD_ROW, TABLE_ROW } from '@/components/hr/leave/leaveView';
import { EmptyBox, ErrorBox, LoadingBox } from './MyHrBits';

interface MyDocumentsTabProps {
  organizationId: string;
  userId: string;
}

/** The person's own HR documents. The files are private and open through a link that works for a few minutes. */
export const MyDocumentsTab: React.FC<MyDocumentsTabProps> = ({ organizationId, userId }) => {
  const [docs, setDocs] = useState<EmployeeDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDocs(await listMyDocuments(organizationId, userId));
      setError(null);
    } catch (e) {
      setError(publicMessage(e, 'Could not load your documents.'));
    } finally {
      setLoading(false);
    }
  }, [organizationId, userId]);

  useEffect(() => {
    void load();
  }, [load]);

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

  if (loading) return <LoadingBox label="Loading your documents" />;
  if (error) return <ErrorBox message={error} onRetry={() => void load()} />;
  if (docs.length === 0) {
    return <EmptyBox icon={FolderOpen} title="No documents yet." note="Your contract and other papers show here when HR adds them." />;
  }

  const today = todayYmd();
  return (
    <div className={TABLE_BOX}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className={TABLE_HEAD_ROW}>
              <th scope="col" className="px-4 font-medium">Document</th>
              <th scope="col" className="px-4 font-medium">Type</th>
              <th scope="col" className="px-4 font-medium">Added</th>
              <th scope="col" className="px-4 font-medium">Expires</th>
              <th scope="col" className="px-4 text-right font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => {
              const expiry = documentExpiry(d.expiresOn, today);
              return (
                <tr key={d.id} className={TABLE_ROW}>
                  <td className="max-w-[18rem] px-4 py-2">
                    <p className="truncate font-medium" title={d.title}>{d.title}</p>
                    <p className="truncate text-xs text-muted-foreground" title={d.fileName}>{d.fileName}</p>
                  </td>
                  <td className="whitespace-nowrap px-4">{DOCUMENT_CATEGORY_LABEL[d.category] ?? 'Other'}</td>
                  <td className="whitespace-nowrap px-4 tabular-nums">{format(d.createdAt, 'd MMM yyyy')}</td>
                  <td className="whitespace-nowrap px-4 tabular-nums">
                    {d.expiresOn ? formatYmd(d.expiresOn) : '—'}
                    {expiry && <StatusPill className="ml-2" tone={expiry.tone}>{expiry.label}</StatusPill>}
                  </td>
                  <td className="whitespace-nowrap px-4 text-right">
                    <Button size="sm" variant="outline" disabled={opening === d.id} onClick={() => void open(d)} aria-label={`Open ${d.title}`}>
                      {opening === d.id ? <Loader2 className="animate-spin" aria-hidden /> : <ExternalLink aria-hidden />}
                      Open
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default MyDocumentsTab;
