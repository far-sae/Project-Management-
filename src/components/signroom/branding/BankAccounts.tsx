// Bank details for invoices, by region: one account for each currency you take. Each region
// asks for its own details (sort code, routing number, IBAN...), checked as they are typed.
import React, { useId } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  BANK_ACCOUNTS_MAX, BANK_FIELDS, BANK_REGIONS, BANK_VALUE_MAX, bankProblems, newBankAccount,
  type BankAccount, type BankRegion,
} from '../../../../api/_signroom/shared/bankDetails';
import { CURRENCIES } from '../../../../api/_signroom/shared/invoiceMath';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';

const ANY = '__any__';

/** A short id for a new account; the server keeps it. */
const newId = () => `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** An account nobody has typed into yet: it says so, instead of a list of empty boxes. */
const untouched = (a: BankAccount) => !Object.values(a.values).some((v) => v.trim());

/** True when every account can be saved: Save waits for this. */
export const bankAccountsReady = (accounts: BankAccount[]): boolean =>
  accounts.every((a) => Object.keys(bankProblems(a)).length === 0);

interface Props {
  accounts: BankAccount[];
  onChange: (next: BankAccount[]) => void;
  disabled: boolean;
}

export const BankAccounts: React.FC<Props> = ({ accounts, onChange, disabled }) => {
  const id = useId();
  const put = (n: number, next: BankAccount) => onChange(accounts.map((a, i) => (i === n ? next : a)));

  const chooseRegion = (n: number, region: BankRegion) => {
    const a = accounts[n];
    const keys = new Set(BANK_FIELDS[region].map((f) => f.key));
    const usual = BANK_REGIONS.find((r) => r.id === a.region)?.currency ?? '';
    put(n, {
      ...a,
      region,
      // The currency follows the region unless it was chosen by hand.
      currency: a.currency === usual ? newBankAccount(region, a.id).currency : a.currency,
      // Details the new region also asks for (the account name, the bank) are kept.
      values: Object.fromEntries(Object.entries(a.values).filter(([k]) => keys.has(k))),
    });
  };

  return (
    <section role="group" aria-label="Bank details" className="flex flex-col gap-3">
      <div>
        <h3 className="text-xs font-medium text-muted-foreground">Bank details (shown on invoices)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Add one account for each currency you take. An invoice shows the account for its currency; when none matches,
          the one set to Any currency, otherwise the first.
        </p>
      </div>

      {accounts.length === 0 && (
        <p className="rounded-lg border border-dashed border-border px-4 py-4 text-center text-sm text-muted-foreground">
          No bank account yet. Add one so clients know where to pay.
        </p>
      )}

      {accounts.map((a, n) => {
        const problems = bankProblems(a);
        const fresh = untouched(a);
        const name = `Bank account ${n + 1}`;
        return (
          <div key={a.id} role="group" aria-label={name} className="flex flex-col gap-3 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex min-w-44 flex-1 flex-col gap-1.5">
                <Label htmlFor={`${id}-${a.id}-region`}>Country or region</Label>
                <Select value={a.region} disabled={disabled} onValueChange={(v) => chooseRegion(n, v as BankRegion)}>
                  <SelectTrigger id={`${id}-${a.id}-region`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {BANK_REGIONS.map((r) => <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex w-36 flex-col gap-1.5">
                <Label htmlFor={`${id}-${a.id}-currency`}>For invoices in</Label>
                <Select
                  value={a.currency || ANY} disabled={disabled}
                  onValueChange={(v) => put(n, { ...a, currency: v === ANY ? '' : v })}
                >
                  <SelectTrigger id={`${id}-${a.id}-currency`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ANY}>Any currency</SelectItem>
                    {CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button" size="icon" variant="ghost" disabled={disabled} aria-label={`Remove ${name.toLowerCase()}`}
                className="text-destructive hover:text-destructive" onClick={() => onChange(accounts.filter((_, i) => i !== n))}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {BANK_FIELDS[a.region].map((f) => {
                const field = `${id}-${a.id}-${f.key}`;
                // Nothing is said about an account nobody has started on.
                const problem = fresh ? '' : problems[f.key];
                return (
                  <div key={f.key} className="flex flex-col gap-1.5">
                    <Label htmlFor={field}>
                      {f.label}{!f.required && <span className="font-normal text-muted-foreground"> (optional)</span>}
                    </Label>
                    <Input
                      id={field} maxLength={BANK_VALUE_MAX} disabled={disabled} placeholder={f.placeholder}
                      autoComplete="off" spellCheck={false} aria-invalid={problem ? true : undefined}
                      aria-describedby={problem ? `${field}-problem` : undefined}
                      value={a.values[f.key] ?? ''}
                      onChange={(e) => put(n, { ...a, values: { ...a.values, [f.key]: e.target.value } })}
                    />
                    {problem && <p id={`${field}-problem`} className="text-xs text-destructive">{problem}</p>}
                  </div>
                );
              })}
            </div>
            {fresh && <p className="text-xs text-muted-foreground">Fill in this account, or remove it, before you save.</p>}
          </div>
        );
      })}

      {accounts.length < BANK_ACCOUNTS_MAX && (
        <Button
          type="button" variant="outline" size="sm" className="self-start" disabled={disabled}
          onClick={() => onChange([...accounts, newBankAccount('uk', newId())])}
        >
          <Plus aria-hidden /> Add bank account
        </Button>
      )}
    </section>
  );
};

export default BankAccounts;
