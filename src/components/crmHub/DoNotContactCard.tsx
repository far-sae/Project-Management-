import React, { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { SetupHint } from '@/components/common/SetupHint';
import { doNotContactList, errorSentence } from '@/services/signals/client';
import type { DoNotContactList } from '../../../api/_prospect/shared/signals';

/**
 * The do-not-contact list of the organisation: one line for each person who
 * was deleted everywhere. Only a code made from their email (and phone) is
 * kept, so the list shows when it happened and who did it, never a name.
 */
export const DoNotContactCard: React.FC = () => {
  const { selected } = useSelectedWorkspace();
  const workspaceId = selected?.workspaceId ?? '';
  const internals = useInternalsVisible();
  const [list, setList] = useState<DoNotContactList | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let alive = true;
    setList(null);
    setProblem('');
    if (!workspaceId) return;
    doNotContactList(workspaceId)
      .then((next) => { if (alive) setList(next); })
      .catch((err: unknown) => { if (alive) setProblem(errorSentence(err, 'The list could not be read.')); });
    return () => { alive = false; };
  }, [workspaceId]);

  if (list && !list.setUp) {
    if (!internals) return null;
    return (
      <section className="max-w-3xl rounded-lg border border-border bg-background p-4 text-sm text-muted-foreground">
        <SetupHint>The do-not-contact list is not set up yet: run supabase/crm_setup.sql in the Supabase SQL editor, then reload.</SetupHint>
      </section>
    );
  }

  return (
    <section className="max-w-3xl overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex min-h-11 flex-col justify-center border-b border-border px-4 py-2.5">
        <h2 className="text-sm font-semibold text-foreground">
          Do-not-contact list{list ? <span className="ml-2 font-normal tabular-nums text-muted-foreground">{list.count}</span> : null}
        </h2>
        <p className="mt-1 text-pretty text-xs text-muted-foreground">
          People you deleted everywhere, for your whole organisation. We keep only a code made from their email and phone number, not the
          email or the number, so no name can be shown here. With the code, a person on this list is never added again by Find leads, an
          import, a form or a saved search, and is never emailed. To delete a person, open the lead and choose Privacy, then “Delete this person everywhere”.
        </p>
      </div>
      {problem && <p role="alert" className="px-4 py-3 text-sm text-destructive">{problem}</p>}
      {list && list.rows.length === 0 && !problem && <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nobody was deleted yet.</p>}
      {list && list.rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">Deleted on</th>
                <th scope="col" className="px-4 py-2 font-medium">By</th>
                <th scope="col" className="px-4 py-2 font-medium">Kept as a code</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr key={row.id} className="border-b border-border/60 last:border-0">
                  <td className="whitespace-nowrap px-4 py-2 tabular-nums">{format(new Date(row.erasedAt), 'd MMM yyyy, HH:mm')}</td>
                  <td className="px-4 py-2">{row.erasedBy ?? 'Somebody who is no longer in the team'}</td>
                  <td className="px-4 py-2 text-muted-foreground">{[row.email ? 'Email' : '', row.phone ? 'Phone number' : ''].filter(Boolean).join(' and ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.count > list.rows.length && <p className="px-4 py-2 text-xs text-muted-foreground">The newest {list.rows.length} of {list.count}.</p>}
        </div>
      )}
    </section>
  );
};
