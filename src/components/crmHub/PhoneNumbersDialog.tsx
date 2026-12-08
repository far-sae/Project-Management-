// The team's own phone numbers, on the Calls page: the numbers it has and
// what each costs, looking for one and buying it, the business details a
// number needs, and giving a number back. Most teams ask for a number: the
// people who run the site check it first, and the team sees each request here.
//
// Everything is decided by the server (the plan, the credits, who may buy,
// who must ask); this window shows it and asks once more before anything that
// costs credits or cannot be undone.
import React, { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { buyTeamNumber, errorSentence, releaseTeamNumber, saveNumberDetails, searchTeamNumbers, teamNumbers } from '@/services/voice/client';
import type { NumberDetails, NumberRequestView, NumberSearch, NumbersOverview, TeamNumber } from '../../../api/_voice/shared/types';
import { usePartOpen } from '@/hooks/usePartOpen';

interface Props {
  open: boolean;
  workspaceId: string;
  onOpenChange: (open: boolean) => void;
}

type Country = 'US' | 'GB';
const COUNTRY: Record<Country, string> = { US: 'United States', GB: 'United Kingdom' };
const day = (iso: string): string => format(new Date(iso), 'd MMM yyyy');
const credits = (n: number): string => `${n.toLocaleString('en-GB')} credits`;
const emptyDetails = (country: Country): NumberDetails => ({
  businessName: '', contactName: '', email: '', phone: '', website: '', businessType: '',
  street: '', city: '', region: '', postalCode: '', country, useCase: '',
});
const BUSINESS_TYPE: Array<[NumberDetails['businessType'], string]> = [
  ['sole_trader', 'Sole trader'], ['company', 'Company'], ['charity', 'Charity'], ['other', 'Other'],
];
/** Where a business may be (the server checks the same list). */
const BUSINESS_COUNTRY: Array<[string, string]> = [
  ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['IE', 'Ireland'], ['AU', 'Australia'], ['NZ', 'New Zealand'],
  ['DE', 'Germany'], ['FR', 'France'], ['ES', 'Spain'], ['IT', 'Italy'], ['NL', 'Netherlands'], ['BE', 'Belgium'], ['SE', 'Sweden'],
  ['DK', 'Denmark'], ['NO', 'Norway'], ['FI', 'Finland'], ['CH', 'Switzerland'], ['AT', 'Austria'], ['PT', 'Portugal'], ['PL', 'Poland'],
  ['IN', 'India'], ['PK', 'Pakistan'], ['AE', 'United Arab Emirates'], ['SG', 'Singapore'], ['ZA', 'South Africa'],
];
const SELECT = 'mt-1 block h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground';

/** What a request's state means, in a few words. */
function requestState(r: NumberRequestView): string {
  if (r.status === 'waiting') return 'Waiting for approval';
  if (r.status === 'refused') return r.reason ? `Refused: ${r.reason}` : 'Refused';
  return r.boughtDisplay ? `Approved. That number was taken, so you got ${r.boughtDisplay}.` : 'Approved. The number is active.';
}

/** The business details a number of one country needs. */
const DetailsForm: React.FC<{
  country: Country;
  value: NumberDetails;
  busy: boolean;
  onChange: (next: NumberDetails) => void;
  onSave: () => void;
  onCancel?: () => void;
}> = ({ country, value, busy, onChange, onSave, onCancel }) => {
  const set = (key: keyof NumberDetails) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => onChange({ ...value, [key]: e.target.value });
  const input = (key: keyof NumberDetails, label: string, auto: string, wide = false, type = 'text') => (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <Label htmlFor={`pn-${key}`}>{label}</Label>
      <Input id={`pn-${key}`} className="mt-1" type={type} autoComplete={auto} maxLength={key === 'website' ? 200 : 120} value={value[key]} onChange={set(key)} />
    </div>
  );
  return (
    <div className="rounded-md border border-border px-3 py-3">
      <p className="text-sm text-foreground">A {COUNTRY[country]} number needs your business details. You give them once.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {input('businessName', 'Legal business name', 'organization', true)}
        <div>
          <Label htmlFor="pn-businessType">Type of business</Label>
          <select id="pn-businessType" className={SELECT} value={value.businessType} onChange={set('businessType')}>
            <option value="">Choose…</option>
            {BUSINESS_TYPE.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        {input('contactName', 'Contact name', 'name')}
        {input('email', 'Email', 'email', false, 'email')}
        {input('phone', 'Phone', 'tel', false, 'tel')}
        {input('website', 'Website (optional)', 'url', true)}
        {input('street', 'Street', 'address-line1', true)}
        {input('city', 'Town or city', 'address-level2')}
        {input('region', country === 'GB' ? 'County' : 'State', 'address-level1')}
        {input('postalCode', country === 'GB' ? 'Postcode' : 'ZIP code', 'postal-code')}
        <div>
          <Label htmlFor="pn-bcountry">Country of the business</Label>
          <select id="pn-bcountry" className={SELECT} value={value.country} onChange={set('country')}>
            {BUSINESS_COUNTRY.filter(([code]) => country !== 'GB' || code === 'GB').map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="pn-useCase">What will you use the number for?</Label>
          <Textarea id="pn-useCase" className="mt-1" rows={2} maxLength={300} value={value.useCase} onChange={set('useCase')} />
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={onSave}>Save details</Button>
        {onCancel && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  );
};

export const PhoneNumbersDialog: React.FC<Props> = ({ open, workspaceId, onOpenChange }) => {
  const ownerLetsBuy = usePartOpen()('action_buy_number'); // the owner can close Buy phone number for one person
  const [overview, setOverview] = useState<NumbersOverview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [country, setCountry] = useState<Country>('US');
  const [digits, setDigits] = useState('');
  const [offered, setOffered] = useState<NumberSearch['numbers'] | null>(null);
  const [searching, setSearching] = useState(false);
  /** The number the person pressed Buy on, waiting for their yes. */
  const [buying, setBuying] = useState<NumberSearch['numbers'][number] | null>(null);
  /** The number the person pressed Give back on, waiting for their yes. */
  const [releasing, setReleasing] = useState<TeamNumber | null>(null);
  const [details, setDetails] = useState<NumberDetails>(emptyDetails('US'));
  const [editDetails, setEditDetails] = useState(false);

  useEffect(() => {
    if (!open || !workspaceId) return;
    let alive = true;
    setOverview(null);
    setProblem(null);
    setOffered(null);
    setBuying(null);
    setReleasing(null);
    setDigits('');
    setCountry('US');
    setEditDetails(false);
    teamNumbers(workspaceId)
      .then((now) => {
        if (!alive) return;
        setOverview(now);
        setDetails(now.details.US ?? emptyDetails('US'));
      })
      .catch((error) => { if (alive) setProblem(errorSentence(error)); });
    return () => { alive = false; };
  }, [open, workspaceId]);

  const changeCountry = (next: Country) => {
    setCountry(next);
    setDigits('');
    setOffered(null);
    setBuying(null);
    setEditDetails(false);
    setDetails(overview?.details[next] ?? emptyDetails(next));
  };

  const search = async () => {
    setSearching(true);
    setBuying(null);
    try {
      setOffered((await searchTeamNumbers(workspaceId, country, digits.trim())).numbers);
    } catch (error) {
      toast.error(errorSentence(error));
    } finally {
      setSearching(false);
    }
  };

  /** Buys the number, or sends the request for it: the server says which happened. */
  const buyOrAsk = async (number: string, display: string, which: Country): Promise<boolean> => {
    setBusy(true);
    try {
      const answer = await buyTeamNumber(workspaceId, number, which);
      setOverview(answer);
      toast.success(answer.outcome === 'requested' ? 'Request sent. We will tell you when it is approved.' : `${display} is yours.`);
      return true;
    } catch (error) {
      toast.error(errorSentence(error));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const buy = async () => {
    if (!buying) return;
    if (await buyOrAsk(buying.number, buying.display, country)) {
      setOffered(null);
      setBuying(null);
    }
  };

  const release = async () => {
    if (!releasing) return;
    setBusy(true);
    try {
      setOverview(await releaseTeamNumber(workspaceId, releasing.id));
      toast.success(`${releasing.display} was given back.`);
      setReleasing(null);
    } catch (error) {
      toast.error(errorSentence(error));
    } finally {
      setBusy(false);
    }
  };

  const saveDetails = async () => {
    setBusy(true);
    try {
      const now = await saveNumberDetails(workspaceId, country, details);
      setOverview(now);
      setDetails(now.details[country] ?? details);
      setEditDetails(false);
      toast.success('Details saved.');
    } catch (error) {
      toast.error(errorSentence(error));
    } finally {
      setBusy(false);
    }
  };

  const full = overview ? overview.held >= overview.max : false;
  /** The next number is one of the plan's own while the owner holds fewer than the plan includes. */
  const nextIsIncluded = overview ? overview.held < overview.included : false;
  const needsDetails = Boolean(overview) && (!overview?.detailsDone[country] || editDetails);
  const onFile = overview?.details[country] ?? null;
  const asks = Boolean(overview?.needsApproval);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Phone numbers</DialogTitle>
          <DialogDescription>
            Your team calls from its own numbers. People who call one of them back reach your team.
          </DialogDescription>
        </DialogHeader>

        {problem ? (
          <p role="alert" className="rounded-md border border-border px-3 py-2 text-sm text-destructive">{problem}</p>
        ) : !overview ? (
          <div className="py-10 text-center text-muted-foreground"><Loader2 className="mx-auto h-6 w-6 animate-spin" aria-hidden /></div>
        ) : (
          <div className="flex flex-col gap-6">
            <section aria-labelledby="pn-yours">
              <h3 id="pn-yours" className="text-sm font-medium text-foreground">Your numbers</h3>
              {overview.numbers.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">Your team has no number of its own yet.</p>
              ) : (
                <ul aria-label="Your numbers" className="mt-2 divide-y divide-border rounded-md border border-border">
                  {overview.numbers.map((n) => (
                    <li key={n.id} className="flex flex-col gap-2 px-3 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium tabular-nums text-foreground">{n.display}</p>
                          <p className="text-xs text-muted-foreground">
                            <span>{COUNTRY[n.country]}</span>
                            <span aria-hidden> · </span>
                            <span>{n.included ? 'Included in your plan' : `${credits(n.cost)} a month`}</span>
                            {n.status === 'active' && <><span aria-hidden> · </span><span>Paid until {day(n.paidUntil)}</span></>}
                          </p>
                        </div>
                        {overview.canRelease && releasing?.id !== n.id && (
                          <Button type="button" variant="ghost" size="sm" className="shrink-0 text-destructive hover:text-destructive" aria-label={`Give back ${n.display}`} onClick={() => setReleasing(n)}>
                            Give back
                          </Button>
                        )}
                      </div>
                      {n.status === 'unpaid' && (
                        <p role="status" className="text-sm text-destructive">
                          Paused: it is not paid for. Your team cannot call from it.
                          {n.keptUntil ? ` It is given back on ${day(n.keptUntil)} unless your team has the credits by then.` : ''}
                        </p>
                      )}
                      {releasing?.id === n.id && (
                        <div className="rounded-md border border-destructive/40 px-3 py-2">
                          <p className="text-sm text-foreground">Give {n.display} back? This cannot be undone: the number is gone for good, and people who call it will not reach you.</p>
                          <div className="mt-2 flex gap-2">
                            <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void release()}>Yes, give it back</Button>
                            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setReleasing(null)}>Keep it</Button>
                          </div>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {overview.mayBuy && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Your plan includes {overview.included} {overview.included === 1 ? 'number' : 'numbers'}. Each one more costs {overview.cost.US.toLocaleString('en-GB')} credits a month in the United States and {overview.cost.GB.toLocaleString('en-GB')} in the United Kingdom.
                </p>
              )}
            </section>

            {overview.requests.length > 0 && (
              <section aria-labelledby="pn-requests">
                <h3 id="pn-requests" className="text-sm font-medium text-foreground">Your requests</h3>
                <ul aria-label="Your requests" className="mt-2 divide-y divide-border rounded-md border border-border">
                  {overview.requests.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-medium tabular-nums text-foreground">{r.display}</p>
                        <p className={`text-xs ${r.status === 'refused' ? 'text-destructive' : 'text-muted-foreground'}`}>
                          <span>{COUNTRY[r.country]}</span>
                          <span aria-hidden> · </span>
                          <span>{requestState(r)}</span>
                        </p>
                      </div>
                      {r.status === 'refused' && ownerLetsBuy && (
                        <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={busy} onClick={() => void buyOrAsk(r.number, r.display, r.country)}>
                          Ask again
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {!ownerLetsBuy ? null : !overview.mayBuy ? (
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5">
                <p className="text-sm text-foreground">Phone numbers cannot be bought for this team.</p>
              </section>
            ) : full ? (
              <p className="rounded-md border border-border px-3 py-2.5 text-sm text-foreground">
                Your team has {overview.held} numbers, the most it can have. Give one back to buy another.
              </p>
            ) : (
              <section aria-labelledby="pn-get" className="flex flex-col gap-3">
                <h3 id="pn-get" className="text-sm font-medium text-foreground">Get a number</h3>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <Label htmlFor="pn-country">Country</Label>
                    <select
                      id="pn-country"
                      className="mt-1 block h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                      value={country}
                      onChange={(e) => changeCountry(e.target.value === 'GB' ? 'GB' : 'US')}
                    >
                      <option value="US">United States</option>
                      <option value="GB">United Kingdom</option>
                    </select>
                  </div>
                  {!needsDetails && (
                    <>
                      <div className="min-w-0 flex-1">
                        <Label htmlFor="pn-digits">{country === 'US' ? 'Area code (optional)' : 'First digits, for example 020 (optional)'}</Label>
                        <Input
                          id="pn-digits"
                          className="mt-1"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder={country === 'US' ? '415' : '020'}
                          value={digits}
                          onChange={(e) => setDigits(e.target.value.replace(/\D/g, ''))}
                          onKeyDown={(e) => { if (e.key === 'Enter') void search(); }}
                        />
                      </div>
                      <Button type="button" variant="outline" disabled={searching} onClick={() => void search()}>
                        {searching ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}Search
                      </Button>
                    </>
                  )}
                </div>

                {onFile && !needsDetails && (
                  <p className="text-xs text-muted-foreground">
                    <span>{[onFile.businessName, onFile.street, onFile.city, onFile.region, onFile.postalCode].join(', ')}</span>
                    {' '}
                    <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => { setDetails(onFile); setEditDetails(true); }}>Change</button>
                  </p>
                )}

                {needsDetails && (
                  <DetailsForm
                    country={country}
                    value={details}
                    busy={busy}
                    onChange={setDetails}
                    onSave={() => void saveDetails()}
                    onCancel={editDetails ? () => { setEditDetails(false); setDetails(onFile ?? emptyDetails(country)); } : undefined}
                  />
                )}

                {offered && offered.length === 0 && <p className="text-sm text-muted-foreground">No number was found. Try another area.</p>}
                {offered && offered.length > 0 && (
                  <ul aria-label="Numbers you can buy" className="divide-y divide-border rounded-md border border-border">
                    {offered.map((n) => (
                      <li key={n.number} className="flex flex-col gap-2 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="min-w-0 text-sm"><span className="font-medium tabular-nums text-foreground">{n.display}</span><span className="ml-2 text-xs text-muted-foreground">{n.place}</span></p>
                          {buying?.number !== n.number && (
                            <Button type="button" size="sm" variant="outline" className="shrink-0" aria-label={`${asks ? 'Ask for' : 'Buy'} ${n.display}`} onClick={() => setBuying(n)}>
                              {asks ? 'Ask for it' : 'Buy'}
                            </Button>
                          )}
                        </div>
                        {buying?.number === n.number && (
                          <div className="rounded-md border border-border px-3 py-2">
                            <p className="text-sm text-foreground">
                              {asks ? `Ask for ${n.display}? We check every number first. Nothing is charged until it is approved.` : `Buy ${n.display}?`}{' '}
                              {nextIsIncluded ? 'It is included in your plan.' : `It costs ${credits(overview.cost[country])} now and ${credits(overview.cost[country])} each month.`}
                            </p>
                            <div className="mt-2 flex gap-2">
                              <Button type="button" size="sm" disabled={busy} onClick={() => void buy()}>{busy && <Loader2 className="animate-spin" aria-hidden />}{asks ? 'Yes, send request' : 'Yes, buy it'}</Button>
                              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setBuying(null)}>No</Button>
                            </div>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
