// The team's own phone numbers, on the Calls page: the numbers it has and
// what each costs, looking for one and buying it, the business address a
// United Kingdom number needs, and giving a number back.
//
// Everything is decided by the server (the plan, the credits, who may buy);
// this window shows it and asks once more before anything that costs credits
// or cannot be undone.
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { buyTeamNumber, errorSentence, releaseTeamNumber, saveNumberAddress, searchTeamNumbers, teamNumbers } from '@/services/voice/client';
import type { NumberAddress, NumberSearch, NumbersOverview, TeamNumber } from '../../../api/_voice/shared/types';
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
const EMPTY_ADDRESS: NumberAddress = { businessName: '', street: '', city: '', region: '', postalCode: '' };
const ADDRESS_FIELDS: Array<[keyof NumberAddress, string, string]> = [
  ['businessName', 'Business name', 'organization'],
  ['street', 'Street', 'address-line1'],
  ['city', 'Town or city', 'address-level2'],
  ['region', 'County', 'address-level1'],
  ['postalCode', 'Postcode', 'postal-code'],
];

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
  const [address, setAddress] = useState<NumberAddress>(EMPTY_ADDRESS);
  const [editAddress, setEditAddress] = useState(false);

  useEffect(() => {
    if (!open || !workspaceId) return;
    let alive = true;
    setOverview(null);
    setProblem(null);
    setOffered(null);
    setBuying(null);
    setReleasing(null);
    setDigits('');
    setEditAddress(false);
    teamNumbers(workspaceId)
      .then((now) => {
        if (!alive) return;
        setOverview(now);
        setAddress(now.address ?? EMPTY_ADDRESS);
      })
      .catch((error) => { if (alive) setProblem(errorSentence(error)); });
    return () => { alive = false; };
  }, [open, workspaceId]);

  const changeCountry = (next: Country) => {
    setCountry(next);
    setDigits('');
    setOffered(null);
    setBuying(null);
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

  const buy = async () => {
    if (!buying) return;
    setBusy(true);
    try {
      setOverview(await buyTeamNumber(workspaceId, buying.number, country));
      toast.success(`${buying.display} is yours.`);
      setOffered(null);
      setBuying(null);
    } catch (error) {
      toast.error(errorSentence(error));
    } finally {
      setBusy(false);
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

  const saveAddress = async () => {
    setBusy(true);
    try {
      const now = await saveNumberAddress(workspaceId, address);
      setOverview(now);
      setAddress(now.address ?? address);
      setEditAddress(false);
      toast.success('Address saved.');
    } catch (error) {
      toast.error(errorSentence(error));
    } finally {
      setBusy(false);
    }
  };

  const full = overview ? overview.held >= overview.max : false;
  /** The next number is one of the plan's own while the owner holds fewer than the plan includes. */
  const nextIsIncluded = overview ? overview.held < overview.included : false;
  const needsAddress = country === 'GB' && (!overview?.address || editAddress);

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

            {!ownerLetsBuy ? null : !overview.mayBuy ? (
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5">
                <p className="text-sm text-foreground">Phone numbers come with the Advanced and Premium plans.</p>
                <Button asChild size="sm" variant="outline"><Link to="/pricing">See plans</Link></Button>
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
                  {!needsAddress && (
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

                {country === 'GB' && overview.address && !editAddress && (
                  <p className="text-xs text-muted-foreground">
                    <span>{[overview.address.businessName, overview.address.street, overview.address.city, overview.address.region, overview.address.postalCode].join(', ')}</span>
                    {' '}
                    <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setEditAddress(true)}>Change</button>
                  </p>
                )}

                {needsAddress && (
                  <div className="rounded-md border border-border px-3 py-3">
                    <p className="text-sm text-foreground">A United Kingdom number needs your business name and address. You give it once.</p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      {ADDRESS_FIELDS.map(([key, label, auto]) => (
                        <div key={key} className={key === 'businessName' || key === 'street' ? 'sm:col-span-2' : undefined}>
                          <Label htmlFor={`pn-${key}`}>{label}</Label>
                          <Input id={`pn-${key}`} className="mt-1" autoComplete={auto} maxLength={120} value={address[key]} onChange={(e) => setAddress((a) => ({ ...a, [key]: e.target.value }))} />
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 flex gap-2">
                      <Button type="button" size="sm" disabled={busy} onClick={() => void saveAddress()}>Save address</Button>
                      {editAddress && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { setEditAddress(false); setAddress(overview.address ?? EMPTY_ADDRESS); }}>Cancel</Button>}
                    </div>
                  </div>
                )}

                {offered && offered.length === 0 && <p className="text-sm text-muted-foreground">No number was found. Try another area.</p>}
                {offered && offered.length > 0 && (
                  <ul aria-label="Numbers you can buy" className="divide-y divide-border rounded-md border border-border">
                    {offered.map((n) => (
                      <li key={n.number} className="flex flex-col gap-2 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="min-w-0 text-sm"><span className="font-medium tabular-nums text-foreground">{n.display}</span><span className="ml-2 text-xs text-muted-foreground">{n.place}</span></p>
                          {buying?.number !== n.number && (
                            <Button type="button" size="sm" variant="outline" className="shrink-0" aria-label={`Buy ${n.display}`} onClick={() => setBuying(n)}>Buy</Button>
                          )}
                        </div>
                        {buying?.number === n.number && (
                          <div className="rounded-md border border-border px-3 py-2">
                            <p className="text-sm text-foreground">
                              Buy {n.display}? {nextIsIncluded ? 'It is included in your plan.' : `It costs ${credits(overview.cost[country])} now and ${credits(overview.cost[country])} each month.`}
                            </p>
                            <div className="mt-2 flex gap-2">
                              <Button type="button" size="sm" disabled={busy} onClick={() => void buy()}>{busy && <Loader2 className="animate-spin" aria-hidden />}Yes, buy it</Button>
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
