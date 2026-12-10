// Bank details on invoices, by region: the boxes each region asks for, the checks on them, how
// they are written on the invoice, and which account an invoice shows.
import { describe, expect, it } from "vitest";
import {
  BANK_FIELDS, BANK_REGIONS, bankAccountFor, bankLines, bankProblems, cleanBankAccount, newBankAccount, type BankAccount,
} from "../../../api/_signroom/shared/bankDetails";

const uk = (values: Record<string, string> = {}, over: Partial<BankAccount> = {}): BankAccount => ({
  id: "b1", region: "uk", currency: "GBP",
  values: { accountName: "Sam Studio Ltd", sortCode: "20-00-00", accountNumber: "55779911", ...values }, ...over,
});
const us = (values: Record<string, string> = {}): BankAccount => ({
  id: "b2", region: "us", currency: "USD",
  values: { accountName: "Sam Studio Inc", bankName: "Northwind Bank", routingNumber: "021000021", accountNumber: "123456789", ...values },
});

describe("the regions and their boxes", () => {
  it("offers the UK, the USA, IBAN countries, Canada, Australia, India and every other country", () => {
    expect(BANK_REGIONS.map((r) => r.label)).toEqual([
      "United Kingdom", "United States", "Europe and other IBAN countries", "Canada", "Australia", "India", "Other countries (SWIFT)",
    ]);
  });

  it("asks each region for its own details", () => {
    const labels = (region: BankAccount["region"]) => BANK_FIELDS[region].map((f) => f.label);
    expect(labels("uk")).toEqual(["Account name", "Bank name", "Sort code", "Account number", "IBAN (for payments from abroad)", "BIC / SWIFT"]);
    expect(labels("us")).toEqual(["Account name", "Bank name", "Routing number (ABA)", "Account number", "Account type", "SWIFT code (for international wires)", "Bank address"]);
    expect(labels("iban")).toEqual(["Account name", "Bank name", "IBAN", "BIC / SWIFT"]);
    expect(labels("ca")).toContain("Transit number");
    expect(labels("au")).toContain("BSB");
    expect(labels("in")).toContain("IFSC");
    expect(labels("other")).toEqual(["Account name", "Bank name", "Bank address", "Account number or IBAN", "SWIFT / BIC", "Other bank code"]);
  });

  it("starts a new account with the region's own currency", () => {
    expect(newBankAccount("uk", "n1")).toEqual({ id: "n1", region: "uk", currency: "GBP", values: {} });
    expect(newBankAccount("us", "n2").currency).toBe("USD");
    expect(newBankAccount("iban", "n3").currency).toBe("EUR");
    expect(newBankAccount("other", "n4").currency).toBe("");
  });
});

describe("the checks", () => {
  it("passes good details", () => {
    expect(bankProblems(uk())).toEqual({});
    expect(bankProblems(us())).toEqual({});
    expect(bankProblems({ id: "e", region: "iban", currency: "EUR", values: { accountName: "Sam Studio GmbH", iban: "DE89 3704 0044 0532 0130 00" } })).toEqual({});
    expect(bankProblems({ id: "i", region: "in", currency: "INR", values: { accountName: "Sam Studio", bankName: "Northwind Bank", accountNumber: "123456789012", ifsc: "sbin0001234" } })).toEqual({});
  });

  it("says plainly what is wrong, box by box", () => {
    expect(bankProblems(uk({ accountName: " ", sortCode: "12345", accountNumber: "1234" }))).toEqual({
      accountName: "Enter the account name.",
      sortCode: "A sort code has 6 digits.",
      accountNumber: "A UK account number has 8 digits.",
    });
    expect(bankProblems(us({ routingNumber: "12345" })).routingNumber).toBe("A routing number has 9 digits.");
    expect(bankProblems(us({ routingNumber: "021000022" })).routingNumber).toBe("This routing number is not right. Check it.");
    expect(bankProblems(uk({ iban: "GB33 BUKB 2020 1555 5555 56" })).iban).toBe("This IBAN is not right. Check it.");
    expect(bankProblems(uk({ bic: "BUKB" })).bic).toBe("A BIC / SWIFT code has 8 or 11 letters and numbers.");
    expect(bankProblems({ id: "o", region: "other", currency: "", values: { accountName: "Sam Studio", bankName: "Northwind Bank" } })).toEqual({
      accountNumber: "Enter the account number or IBAN.",
      swift: "Enter the SWIFT / BIC code.",
    });
  });

  it("keeps the details tidy: sort code with dashes, IBAN in groups of four, codes in capitals", () => {
    const tidy = cleanBankAccount(uk({ sortCode: "200000", accountNumber: " 5577 9911 ", iban: "gb33bukb20201555555555", bic: "bukb gb22" }));
    expect(tidy.values).toEqual({
      accountName: "Sam Studio Ltd", sortCode: "20-00-00", accountNumber: "55779911", iban: "GB33 BUKB 2020 1555 5555 55", bic: "BUKBGB22",
    });
    // Empty boxes are not kept.
    expect(cleanBankAccount(uk({ bankName: "  " })).values).not.toHaveProperty("bankName");
  });
});

describe("on the invoice", () => {
  it("writes each detail on its own line, in the region's order", () => {
    expect(bankLines(cleanBankAccount(uk({ bankName: "Northwind Bank" })))).toEqual([
      "Account name: Sam Studio Ltd", "Bank name: Northwind Bank", "Sort code: 20-00-00", "Account number: 55779911",
    ]);
    expect(bankLines(us())).toEqual([
      "Account name: Sam Studio Inc", "Bank name: Northwind Bank", "Routing number (ABA): 021000021", "Account number: 123456789",
    ]);
  });

  it("shows the account in the invoice's currency, else one for any currency, else the first", () => {
    const gbp = uk();
    const usd = us();
    const any: BankAccount = { id: "b3", region: "other", currency: "", values: { accountName: "Sam Studio", bankName: "Northwind Bank", accountNumber: "1", swift: "NWBKGB2L" } };
    expect(bankAccountFor([gbp, usd], "USD")).toBe(usd);
    expect(bankAccountFor([gbp, usd], "GBP")).toBe(gbp);
    expect(bankAccountFor([gbp, any, usd], "EUR")).toBe(any);
    expect(bankAccountFor([gbp, usd], "EUR")).toBe(gbp);
    expect(bankAccountFor([], "GBP")).toBeUndefined();
    expect(bankAccountFor(undefined, "GBP")).toBeUndefined();
  });
});
