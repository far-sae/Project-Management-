// "Number requests" on the admin page, for the people who run the site only:
// every team's request for a phone number, with its business details, and
// Approve or Refuse. Approve buys the number for the team (its plan and
// credits, as when a team buys one itself). When the exact number was taken
// meanwhile, a similar number in the same area can be bought instead.
//
// The server checks by user id who may see and answer these; this page only
// shows what it answers.
import React, { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { approveNumberRequest, errorSentence, numberRequests, refuseNumberRequest, VoiceError } from '@/services/voice/client';
import type { NumberReviewItem } from '../../../api/_voice/shared/types';

const COUNTRY: Record<string, string> = { US: 'United States', GB: 'United Kingdom' };
const TYPE: Record<string, string> = { sole_trader: 'Sole trader', company: 'Company', charity: 'Charity', other: 'Other' };
const BUSINESS_COUNTRY: Record<string, string> = {
  US: 'United States', GB: 'United Kingdom', CA: 'Canada', IE: 'Ireland', AU: 'Australia', NZ: 'New Zealand', DE: 'Germany', FR: 'France',
  ES: 'Spain', IT: 'Italy', NL: 'Netherlands', BE: 'Belgium', SE: 'Sweden', DK: 'Denmark', NO: 'Norway', FI: 'Finland', CH: 'Switzerland',
  AT: 'Austria', PT: 'Portugal', PL: 'Poland', IN: 'India', PK: 'Pakistan', AE: 'United Arab Emirates', SG: 'Singapore', ZA: 'South Africa',
};
const day = (iso: string): string => format(new Date(iso), 'd MMM yyyy, HH:mm');

function stateOf(r: NumberReviewItem): string {
  if (r.status === 'waiting') return 'Waiting for approval';
  if (r.status === 'buying') return 'Being bought. Look again in a few minutes.';
  if (r.status === 'refused') return r.reason ? `Refused: ${r.reason}` : 'Refused';
  return r.boughtDisplay ? `Approved. ${r.boughtDisplay} was bought instead.` : 'Approved';
}

export const NumberRequests: React.FC = () => {
  const [items, setItems] = useState<NumberReviewItem[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The request whose exact number was taken: a similar one may be bought. */
  const [gone, setGone] = useState<{ id: string; message: string } | null>(null);
  /** The request being refused, and the reason typed so far. */
  const [refusing, setRefusing] = useState<{ id: string; reason: string } | null>(null);

  useEffect(() => {
    let alive = true;
    numberRequests()
      .then((list) => { if (alive) setItems(list.requests); })
      .catch((error) => { if (alive) setProblem(errorSentence(error)); });
    return () => { alive = false; };
  }, []);

  const approve = async (r: NumberReviewItem, similar: boolean) => {
    setBusy(r.id);
    try {
      setItems((await approveNumberRequest(r.id, similar)).requests);
      setGone(null);
      toast.success(`Approved. The number was bought for ${r.organizationName}.`);
    } catch (error) {
      if (error instanceof VoiceError && error.gone) setGone({ id: r.id, message: errorSentence(error) });
      else toast.error(errorSentence(error));
    } finally {
      setBusy(null);
    }
  };

  const refuse = async () => {
    if (!refusing) return;
    setBusy(refusing.id);
    try {
      setItems((await refuseNumberRequest(refusing.id, refusing.reason.trim())).requests);
      setRefusing(null);
      setGone(null);
      toast.success('Refused. The team was told why.');
    } catch (error) {
      toast.error(errorSentence(error));
    } finally {
      setBusy(null);
    }
  };

  if (problem) return <p role="alert" className="rounded-md border border-border px-3 py-2 text-sm text-destructive">{problem}</p>;
  if (!items) return <div className="py-10 text-center text-muted-foreground"><Loader2 className="mx-auto h-6 w-6 animate-spin" aria-hidden /></div>;

  return (
    <section aria-labelledby="nr-title" className="flex flex-col gap-3">
      <div>
        <h2 id="nr-title" className="text-lg font-semibold text-foreground">Number requests</h2>
        <p className="text-sm text-muted-foreground">Teams ask for a phone number here. Nothing is bought or charged until you approve it.</p>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No number requests yet.</p>
      ) : (
        <ul aria-label="Number requests" className="divide-y divide-border rounded-md border border-border bg-card">
          {items.map((r) => {
            const x = r.details;
            const open = r.status === 'waiting';
            return (
              <li key={r.id} className="flex flex-col gap-3 px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      <span>{r.organizationName}</span>
                      <span aria-hidden> · </span>
                      <span className="tabular-nums">{r.display}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <span>{COUNTRY[r.country]}</span>
                      {r.place && <><span aria-hidden> · </span><span>{r.place}</span></>}
                      <span aria-hidden> · </span>
                      <span>Asked {day(r.askedAt)}</span>
                    </p>
                    <p className={`mt-1 text-sm ${r.status === 'refused' ? 'text-destructive' : 'text-foreground'}`}>{stateOf(r)}</p>
                  </div>
                  {open && refusing?.id !== r.id && (
                    <div className="flex shrink-0 gap-2">
                      <Button type="button" size="sm" disabled={busy !== null} aria-label={`Approve ${r.display}`} onClick={() => void approve(r, false)}>
                        {busy === r.id && <Loader2 className="animate-spin" aria-hidden />}Approve
                      </Button>
                      <Button type="button" size="sm" variant="outline" disabled={busy !== null} aria-label={`Refuse ${r.display}`} onClick={() => setRefusing({ id: r.id, reason: '' })}>
                        Refuse
                      </Button>
                    </div>
                  )}
                </div>

                <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                  <div><dt className="inline text-muted-foreground">Business: </dt><dd className="inline text-foreground">{x.businessName}{x.businessType ? ` (${TYPE[x.businessType]})` : ''}</dd></div>
                  <div><dt className="inline text-muted-foreground">Contact: </dt><dd className="inline text-foreground">{x.contactName}</dd></div>
                  <div><dt className="inline text-muted-foreground">Email: </dt><dd className="inline break-all text-foreground">{x.email}</dd></div>
                  <div><dt className="inline text-muted-foreground">Phone: </dt><dd className="inline text-foreground">{x.phone}</dd></div>
                  {x.website && <div><dt className="inline text-muted-foreground">Website: </dt><dd className="inline break-all text-foreground">{x.website}</dd></div>}
                  <div className="sm:col-span-2">
                    <dt className="inline text-muted-foreground">Address: </dt>
                    <dd className="inline text-foreground">{[x.street, x.city, x.region, x.postalCode, BUSINESS_COUNTRY[x.country] ?? x.country].filter(Boolean).join(', ')}</dd>
                  </div>
                  <div className="sm:col-span-2"><dt className="inline text-muted-foreground">For: </dt><dd className="inline text-foreground">{x.useCase}</dd></div>
                </dl>

                {open && gone?.id === r.id && (
                  <div role="status" className="rounded-md border border-border px-3 py-2">
                    <p className="text-sm text-foreground">{gone.message}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button type="button" size="sm" disabled={busy !== null} onClick={() => void approve(r, true)}>Buy a similar number in the same area</Button>
                      <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => setRefusing({ id: r.id, reason: '' })}>Refuse</Button>
                    </div>
                  </div>
                )}

                {open && refusing?.id === r.id && (
                  <div className="rounded-md border border-destructive/40 px-3 py-2">
                    <Label htmlFor={`nr-reason-${r.id}`}>Reason (the team sees it)</Label>
                    <Textarea
                      id={`nr-reason-${r.id}`}
                      className="mt-1"
                      rows={2}
                      maxLength={300}
                      value={refusing.reason}
                      onChange={(e) => setRefusing({ id: r.id, reason: e.target.value })}
                    />
                    <div className="mt-2 flex gap-2">
                      <Button type="button" size="sm" variant="destructive" disabled={busy !== null || refusing.reason.trim().length < 2} onClick={() => void refuse()}>
                        Refuse request
                      </Button>
                      <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => setRefusing(null)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default NumberRequests;
