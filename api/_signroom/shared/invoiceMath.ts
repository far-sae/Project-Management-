import { AppError } from "../errors.js";
import type { Invoice, InvoiceLine } from "./types.js";

/** Copied from Signroom lib/v2/invoice-math.ts and billing.ts (money, balance, currencies). */

/**
 * The currencies an invoice, a receipt or a billing plan can be in: every one
 * the app lists that has pennies (two decimals), because amounts are kept in
 * hundredths. Yen and won have none, so they are left out.
 */
export const CURRENCIES = [
  "GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "AED",
  "SGD", "CHF", "ZAR", "BRL", "CNY", "MXN", "SEK", "NOK", "DKK", "HKD", "PLN",
];

export function decimal(value: unknown, places: number): number {
  const s = String(value ?? "").trim();
  if (!new RegExp("^\\d{1,9}(?:\\.\\d{1," + places + "})?$").test(s))
    throw new AppError("Enter a valid positive decimal amount.");
  const [whole, fraction = ""] = s.split(".");
  const amount = Number(whole) * 10 ** places + Number(fraction.padEnd(places, "0"));
  if (!Number.isSafeInteger(amount)) throw new AppError("Amount is too large.");
  return amount;
}

export function totals(
  value: unknown,
  tax: unknown,
): Pick<Invoice, "lines" | "taxBps" | "subtotalMinor" | "taxMinor" | "totalMinor"> {
  if (!Array.isArray(value) || !value.length || value.length > 100)
    throw new AppError("Add 1 to 100 invoice line items.");
  const defaultTaxBps = decimal(tax ?? "0", 2);
  if (defaultTaxBps > 10000) throw new AppError("Tax rate must be between 0 and 100 percent.");
  const perItem = value.some((v) => v && typeof v === "object" && v.taxPercent !== undefined);
  const lines: InvoiceLine[] = value.map((v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new AppError("Invalid invoice line item.");
    const description = String(v.description || "")
        .trim()
        .slice(0, 1500),
      quantityMilli = decimal(v.quantity, 3),
      rateMinor = decimal(v.rate, 2);
    if (!description || !quantityMilli)
      throw new AppError("Each line needs a description and quantity greater than zero.");
    // A discount on the line, as Xero has it: the percent comes off quantity x price, before tax.
    const discountBps = v.discountPercent === undefined || String(v.discountPercent).trim() === "" ? 0 : decimal(v.discountPercent, 2);
    if (discountBps > 10000) throw new AppError("A discount must be between 0 and 100 percent.");
    const grossMinor = (BigInt(quantityMilli) * BigInt(rateMinor) + BigInt(500)) / BigInt(1000);
    const totalMinor = Number((grossMinor * BigInt(10000 - discountBps) + BigInt(5000)) / BigInt(10000));
    if (totalMinor > 1e12) throw new AppError("Line total is too large.");
    const billingType = String(v.billingType || "One-off");
    if (!["One-off", "Monthly", "Quarterly", "Yearly", "Custom"].includes(billingType))
      throw new AppError("Choose a supported billing type.");
    const billingLabel = String(v.billingLabel || "").trim();
    if (
      billingType === "Custom" &&
      (!billingLabel || billingLabel.length > 80 || /[\x00-\x1f]/.test(billingLabel))
    )
      throw new AppError("Enter a custom billing label up to 80 characters, without line breaks.");
    const taxBps = v.taxPercent === undefined ? defaultTaxBps : decimal(v.taxPercent, 2);
    if (taxBps > 10000) throw new AppError("Tax rate must be between 0 and 100 percent.");
    const taxMinor = Number((BigInt(totalMinor) * BigInt(taxBps) + BigInt(5000)) / BigInt(10000));
    return {
      description,
      quantityMilli,
      rateMinor,
      totalMinor,
      billingType: billingType as NonNullable<InvoiceLine["billingType"]>,
      ...(billingType === "Custom" ? { billingLabel } : {}),
      ...(discountBps ? { discountBps } : {}),
      ...(perItem ? { taxBps, taxMinor } : {}),
    };
  });
  const taxBps = decimal(tax ?? "0", 2);
  if (taxBps > 10000) throw new AppError("Tax rate must be between 0 and 100 percent.");
  const subtotalMinor = lines.reduce((n, l) => n + l.totalMinor, 0);
  if (subtotalMinor > 1e12) throw new AppError("Invoice total is too large.");
  const taxMinor = perItem
    ? lines.reduce((sum, l) => sum + (l.taxMinor || 0), 0)
    : Number((BigInt(subtotalMinor) * BigInt(taxBps) + BigInt(5000)) / BigInt(10000));
  return { lines, taxBps, subtotalMinor, taxMinor, totalMinor: subtotalMinor + taxMinor };
}

/** The tax of an invoice added up per rate, highest rate first: one line each on the invoice ("Total VAT 20%"). */
export function taxByRate(i: Pick<Invoice, "lines" | "taxBps" | "taxMinor">): Array<{ bps: number; taxMinor: number }> {
  const perLine = i.lines.some((l) => l.taxBps !== undefined);
  if (!perLine) return i.taxBps || i.taxMinor ? [{ bps: i.taxBps, taxMinor: i.taxMinor }] : [];
  const sums = new Map<number, number>();
  for (const l of i.lines) {
    const bps = l.taxBps ?? i.taxBps;
    sums.set(bps, (sums.get(bps) ?? 0) + (l.taxMinor ?? 0));
  }
  return [...sums.entries()]
    .filter(([bps, taxMinor]) => bps > 0 || taxMinor > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([bps, taxMinor]) => ({ bps, taxMinor }));
}

/** What tax is called where the money is used: VAT in the UK, Europe and the Emirates, GST in India, Australia, New Zealand and Canada. */
export function taxWord(currency: string): "VAT" | "GST" | "Tax" {
  if (["GBP", "EUR", "AED"].includes(currency)) return "VAT";
  if (["INR", "AUD", "NZD", "CAD"].includes(currency)) return "GST";
  return "Tax";
}

export function money(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    currencyDisplay: "code",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

export function balance(i: Invoice): number {
  return i.totalMinor - i.payments.reduce((n, p) => n + p.amountMinor, 0);
}
