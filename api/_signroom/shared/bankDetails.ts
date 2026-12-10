/**
 * Bank details on invoices, by region. Each region asks for its own details
 * (a sort code in the UK, a routing number in the USA, an IBAN in Europe...),
 * checks them the way its banks write them, and an invoice prints the account
 * kept for its currency. Used by the settings screen (the boxes and the
 * checks as you type) and by the server (the same checks on save, and the
 * lines on the invoice PDF). Nothing here holds a secret or reads a request.
 */
import { CURRENCIES } from "./invoiceMath.js";

export type BankRegion = "uk" | "us" | "iban" | "ca" | "au" | "in" | "other";

export type BankAccount = {
  id: string;
  region: BankRegion;
  /** The invoices it is shown on: a currency code, or "" for any currency. */
  currency: string;
  /** The details, by the keys of BANK_FIELDS[region]. */
  values: Record<string, string>;
};

type Check =
  | "sortCode" | "ukAccount" | "routing" | "usAccount" | "iban" | "bic" | "caInstitution" | "caTransit"
  | "caAccount" | "bsb" | "auAccount" | "inAccount" | "ifsc" | "accountOrIban";

export type BankField = {
  key: string;
  label: string;
  required?: boolean;
  check?: Check;
  /** What to ask for when it is empty ("Enter the ..."), when not the label in small letters. */
  ask?: string;
  placeholder?: string;
};

export const BANK_REGIONS: Array<{ id: BankRegion; label: string; currency: string }> = [
  { id: "uk", label: "United Kingdom", currency: "GBP" },
  { id: "us", label: "United States", currency: "USD" },
  { id: "iban", label: "Europe and other IBAN countries", currency: "EUR" },
  { id: "ca", label: "Canada", currency: "CAD" },
  { id: "au", label: "Australia", currency: "AUD" },
  { id: "in", label: "India", currency: "INR" },
  { id: "other", label: "Other countries (SWIFT)", currency: "" },
];

const NAME: BankField = { key: "accountName", label: "Account name", required: true };
const BANK: BankField = { key: "bankName", label: "Bank name" };

export const BANK_FIELDS: Record<BankRegion, BankField[]> = {
  uk: [
    NAME,
    BANK,
    { key: "sortCode", label: "Sort code", required: true, check: "sortCode", placeholder: "12-34-56" },
    { key: "accountNumber", label: "Account number", required: true, check: "ukAccount", placeholder: "12345678" },
    { key: "iban", label: "IBAN (for payments from abroad)", check: "iban" },
    { key: "bic", label: "BIC / SWIFT", check: "bic" },
  ],
  us: [
    NAME,
    { ...BANK, required: true },
    { key: "routingNumber", label: "Routing number (ABA)", required: true, check: "routing", ask: "routing number", placeholder: "9 digits" },
    { key: "accountNumber", label: "Account number", required: true, check: "usAccount" },
    { key: "accountType", label: "Account type", placeholder: "Checking or savings" },
    { key: "swift", label: "SWIFT code (for international wires)", check: "bic" },
    { key: "bankAddress", label: "Bank address" },
  ],
  iban: [NAME, BANK, { key: "iban", label: "IBAN", required: true, check: "iban", ask: "IBAN" }, { key: "bic", label: "BIC / SWIFT", check: "bic" }],
  ca: [
    NAME,
    BANK,
    { key: "institutionNumber", label: "Institution number", required: true, check: "caInstitution", placeholder: "3 digits" },
    { key: "transitNumber", label: "Transit number", required: true, check: "caTransit", placeholder: "5 digits" },
    { key: "accountNumber", label: "Account number", required: true, check: "caAccount" },
    { key: "swift", label: "SWIFT code (for international wires)", check: "bic" },
  ],
  au: [
    NAME,
    BANK,
    { key: "bsb", label: "BSB", required: true, check: "bsb", ask: "BSB", placeholder: "123-456" },
    { key: "accountNumber", label: "Account number", required: true, check: "auAccount" },
    { key: "swift", label: "SWIFT code (for international wires)", check: "bic" },
  ],
  in: [
    NAME,
    { ...BANK, required: true },
    { key: "accountNumber", label: "Account number", required: true, check: "inAccount" },
    { key: "ifsc", label: "IFSC", required: true, check: "ifsc", ask: "IFSC", placeholder: "SBIN0001234" },
    { key: "swift", label: "SWIFT code (for international wires)", check: "bic" },
  ],
  other: [
    NAME,
    { ...BANK, required: true },
    { key: "bankAddress", label: "Bank address" },
    { key: "accountNumber", label: "Account number or IBAN", required: true, check: "accountOrIban", ask: "account number or IBAN" },
    { key: "swift", label: "SWIFT / BIC", required: true, check: "bic", ask: "SWIFT / BIC code" },
    { key: "routingCode", label: "Other bank code" },
  ],
};

export const BANK_ACCOUNTS_MAX = 10;
export const BANK_VALUE_MAX = 140;

export const isBankRegion = (v: unknown): v is BankRegion => BANK_REGIONS.some((r) => r.id === v);
export const isBankCurrency = (v: unknown): v is string => v === "" || CURRENCIES.includes(v as string);

/** A new, empty account of a region, for the invoices in that region's own currency. */
export const newBankAccount = (region: BankRegion, id: string): BankAccount => ({
  id,
  region,
  currency: BANK_REGIONS.find((r) => r.id === region)?.currency ?? "",
  values: {},
});

const digits = (v: string) => v.replace(/[\s-]/g, "");
const squash = (v: string) => v.replace(/\s+/g, "").toUpperCase();
const looksLikeIban = (v: string) => /^[A-Z]{2}\d{2}[A-Z0-9]{8,}$/.test(squash(v));

/** A value as it is kept: trimmed, and written the way its banks write it. */
function tidy(value: string, check: Check | undefined): string {
  const v = value.trim();
  if (!v) return "";
  switch (check) {
    case "sortCode": {
      const d = digits(v);
      return /^\d{6}$/.test(d) ? `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}` : v;
    }
    case "bsb": {
      const d = digits(v);
      return /^\d{6}$/.test(d) ? `${d.slice(0, 3)}-${d.slice(3)}` : v;
    }
    case "iban":
      return squash(v).replace(/(.{4})(?=.)/g, "$1 ");
    case "accountOrIban":
      return looksLikeIban(v) ? squash(v).replace(/(.{4})(?=.)/g, "$1 ") : v.replace(/\s+/g, "");
    case "bic":
    case "ifsc":
      return squash(v);
    case "ukAccount":
    case "routing":
    case "usAccount":
    case "caInstitution":
    case "caTransit":
    case "caAccount":
    case "auAccount":
    case "inAccount":
      return digits(v);
    default:
      return v.replace(/\s+/g, " ");
  }
}

/** ABA routing numbers carry a check digit: 3·7·1 weights, a multiple of 10. */
function routingOk(d: string): boolean {
  const n = d.split("").map(Number);
  return (3 * (n[0] + n[3] + n[6]) + 7 * (n[1] + n[4] + n[7]) + (n[2] + n[5] + n[8])) % 10 === 0;
}

/** The IBAN check: the first four characters moved to the end, letters as numbers, remainder 1 when divided by 97. */
function ibanOk(value: string): boolean {
  const v = squash(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return false;
  const moved = v.slice(4) + v.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const n = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of n) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

const between = (d: string, min: number, max: number) => new RegExp(`^\\d{${min},${max}}$`).test(d);

/** What is wrong with one detail, already tidied, or "" when it is right. */
function problemOf(v: string, check: Check | undefined): string {
  if (v.length > BANK_VALUE_MAX) return `Keep each bank detail under ${BANK_VALUE_MAX} characters.`;
  switch (check) {
    case "sortCode":
      return /^\d{2}-\d{2}-\d{2}$/.test(v) ? "" : "A sort code has 6 digits.";
    case "ukAccount":
      return /^\d{8}$/.test(v) ? "" : "A UK account number has 8 digits.";
    case "routing":
      return !/^\d{9}$/.test(v) ? "A routing number has 9 digits." : routingOk(v) ? "" : "This routing number is not right. Check it.";
    case "usAccount":
      return between(v, 4, 17) ? "" : "A US account number has 4 to 17 digits.";
    case "iban":
      return ibanOk(v) ? "" : "This IBAN is not right. Check it.";
    case "accountOrIban":
      if (looksLikeIban(v)) return ibanOk(v) ? "" : "This IBAN is not right. Check it.";
      return /^[A-Za-z0-9/.-]{1,34}$/.test(v) ? "" : "Use only letters and numbers in the account number.";
    case "bic":
      return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v) ? "" : "A BIC / SWIFT code has 8 or 11 letters and numbers.";
    case "caInstitution":
      return /^\d{3}$/.test(v) ? "" : "An institution number has 3 digits.";
    case "caTransit":
      return /^\d{5}$/.test(v) ? "" : "A transit number has 5 digits.";
    case "caAccount":
      return between(v, 7, 12) ? "" : "A Canadian account number has 7 to 12 digits.";
    case "bsb":
      return /^\d{3}-\d{3}$/.test(v) ? "" : "A BSB has 6 digits.";
    case "auAccount":
      return between(v, 6, 10) ? "" : "An Australian account number has 6 to 10 digits.";
    case "inAccount":
      return between(v, 9, 18) ? "" : "An Indian account number has 9 to 18 digits.";
    case "ifsc":
      return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v) ? "" : "An IFSC has 11 characters, like SBIN0001234.";
    default:
      return "";
  }
}

/** The account as it is kept: only its region's details, tidied, and none left empty. */
export function cleanBankAccount(a: BankAccount): BankAccount {
  const values: Record<string, string> = {};
  for (const f of BANK_FIELDS[a.region]) {
    const v = tidy(String(a.values[f.key] ?? ""), f.check);
    if (v) values[f.key] = v;
  }
  return { id: a.id, region: a.region, currency: a.currency, values };
}

/** What is wrong, box by box (the field's key → a plain sentence). Empty when the account is right. */
export function bankProblems(a: BankAccount): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of BANK_FIELDS[a.region]) {
    const v = tidy(String(a.values[f.key] ?? ""), f.check);
    if (!v) {
      if (f.required) out[f.key] = `Enter the ${f.ask ?? f.label.toLowerCase()}.`;
      continue;
    }
    const problem = problemOf(v, f.check);
    if (problem) out[f.key] = problem;
  }
  return out;
}

/** The lines on the invoice: "Sort code: 12-34-56", in the region's order. */
export function bankLines(a: BankAccount): string[] {
  return BANK_FIELDS[a.region].filter((f) => a.values[f.key]?.trim()).map((f) => `${f.label}: ${a.values[f.key].trim()}`);
}

/** The account an invoice shows: the one for its currency, else one for any currency, else the first. */
export function bankAccountFor(accounts: BankAccount[] | undefined, currency: string): BankAccount | undefined {
  if (!accounts?.length) return undefined;
  return accounts.find((a) => a.currency === currency) ?? accounts.find((a) => a.currency === "") ?? accounts[0];
}
