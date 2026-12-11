// The legal numbers of an employer, by country: what is asked, the check of
// each number's format, the list of what the law needs, and the masking.
// Every number here is made up; each has the right format.
import { describe, expect, it } from 'vitest';
import {
  TAX_COUNTRIES, checkStateRow, checkTaxNumbers, checklistOf, cleanTaxNumber, fieldOf, fieldsOf, isTaxCountry, maskNumber, taxNumberProblem,
} from '@/lib/payrollTaxNumbers';

const ok = (country: string, key: string, value: string) => expect(taxNumberProblem(country, key, value), `${country}.${key} ${value}`).toBeNull();
const bad = (country: string, key: string, value: string) => expect(taxNumberProblem(country, key, value), `${country}.${key} ${value}`).toBeTruthy();

describe('the countries an employer can be in', () => {
  it('lists the eleven countries, in the order they are offered', () => {
    expect(TAX_COUNTRIES.map((c) => c.code)).toEqual(['GB', 'US', 'IN', 'IE', 'DE', 'FR', 'NL', 'ES', 'IT', 'PL', 'CH']);
    expect(isTaxCountry('IN')).toBe(true);
    expect(isTaxCountry('BR')).toBe(false);
  });

  it('asks each country for its own numbers, by their own names', () => {
    const labels = (country: string) => fieldsOf(country).map((f) => f.label);
    expect(labels('GB')).toEqual(['Employer PAYE reference', 'Accounts Office reference', 'Pension scheme reference']);
    expect(labels('US')).toEqual(['EIN (Employer Identification Number)']);
    expect(labels('IN')).toEqual(['TAN', 'PAN of the business', 'EPF establishment code', 'ESIC employer code', 'Professional tax: state', 'Professional tax: number']);
    expect(labels('IE')).toEqual(['Employer registered number']);
    expect(labels('DE')).toEqual(['Steuernummer', 'Betriebsnummer']);
    expect(labels('FR')).toEqual(['SIRET', 'URSSAF account number']);
    expect(labels('NL')).toEqual(['Loonheffingennummer']);
    expect(labels('ES')).toEqual(['NIF', 'CCC (Código de Cuenta de Cotización)']);
    expect(labels('IT')).toEqual(['Codice fiscale', 'INPS matricola']);
    expect(labels('PL')).toEqual(['NIP', 'REGON (ZUS payer)']);
    expect(labels('CH')).toEqual(['UID', 'AHV/AVS number']);
  });

  it('tells where to find every number, and gives an example that passes its own check', () => {
    for (const country of TAX_COUNTRIES) {
      for (const field of fieldsOf(country.code)) {
        expect(field.where.length, `${country.code}.${field.key}`).toBeGreaterThan(10);
        expect(taxNumberProblem(country.code, field.key, field.example), `${country.code}.${field.key} example`).toBeNull();
      }
    }
  });
});

describe('format checks', () => {
  it('United Kingdom', () => {
    ok('GB', 'paye_reference', '123/AB456');
    ok('GB', 'paye_reference', ' 123/ab456 ');
    ok('GB', 'paye_reference', '123/A123456789');
    bad('GB', 'paye_reference', '12/AB456');
    bad('GB', 'paye_reference', '123AB456');
    bad('GB', 'paye_reference', '123/AB45678901234');
    ok('GB', 'accounts_office_reference', '123PA00012345');
    ok('GB', 'accounts_office_reference', '123PX0012345X');
    bad('GB', 'accounts_office_reference', '123PA0001234');
    bad('GB', 'accounts_office_reference', '123QA00012345');
    ok('GB', 'pension_scheme', '');
    ok('GB', 'pension_scheme', 'EMP000123456');
    bad('GB', 'pension_scheme', '=cmd()');
  });

  it('United States', () => {
    ok('US', 'ein', '12-3456789');
    ok('US', 'ein', '123456789');
    bad('US', 'ein', '12-345678');
    bad('US', 'ein', '12-34567890');
    bad('US', 'ein', 'AB-1234567');
    expect(cleanTaxNumber('US', 'ein', '123456789')).toBe('12-3456789');
    expect(checkStateRow({ state: 'CA', taxId: '123-4567-8', unemploymentId: '123-4567-8' })).toEqual({});
    expect(checkStateRow({ state: 'TX', taxId: '', unemploymentId: '12-345678-9' })).toEqual({}); // a state with no income tax
    expect(checkStateRow({ state: 'ZZ', taxId: '', unemploymentId: '=1+1' })).toEqual({ state: expect.any(String), unemploymentId: expect.any(String) });
    expect(checkStateRow({ state: 'CA', taxId: ' ', unemploymentId: '' })).toEqual({ taxId: expect.stringMatching(/at least one/) });
  });

  it('India', () => {
    ok('IN', 'tan', 'DELK12345B');
    ok('IN', 'tan', 'delk12345b');
    bad('IN', 'tan', 'DEL12345B');
    bad('IN', 'tan', 'DELK1234B5');
    ok('IN', 'pan', 'AAKCK1234F');
    bad('IN', 'pan', 'AAKXK1234F'); // the fourth letter says what kind of holder it is
    bad('IN', 'pan', 'AAKCK123F');
    ok('IN', 'epf_code', 'MHBAN0012345000');
    ok('IN', 'epf_code', 'MH/BAN/0012345/000');
    ok('IN', 'epf_code', '0012345');
    bad('IN', 'epf_code', 'MHBAN');
    ok('IN', 'esic_code', '31000123450001001');
    bad('IN', 'esic_code', '3100012345000100');
    ok('IN', 'pt_state', '');
    ok('IN', 'pt_state', 'Maharashtra');
    ok('IN', 'pt_number', '27123456789P');
    bad('IN', 'pt_number', '@SUM(A1)');
  });

  it('Ireland, Germany, the Netherlands', () => {
    ok('IE', 'employer_number', '1234567T');
    ok('IE', 'employer_number', '0034567TW');
    bad('IE', 'employer_number', '123456T');
    ok('DE', 'steuernummer', '12/345/67890');
    ok('DE', 'steuernummer', '143/123/12345');
    ok('DE', 'steuernummer', '2893081508152');
    bad('DE', 'steuernummer', '12/345/6');
    bad('DE', 'steuernummer', '123456789012');
    ok('DE', 'betriebsnummer', '12345678');
    bad('DE', 'betriebsnummer', '1234567');
    ok('NL', 'loonheffingennummer', '123456782L01');
    bad('NL', 'loonheffingennummer', '123456789L01'); // fails the check of the nine digits
    bad('NL', 'loonheffingennummer', '123456782L00');
    bad('NL', 'loonheffingennummer', '123456782B01');
  });

  it('France', () => {
    ok('FR', 'siret', '50123456700011');
    ok('FR', 'siret', '501 234 567 00011');
    bad('FR', 'siret', '50123456700012');
    bad('FR', 'siret', '5012345670001');
    ok('FR', 'siret', '35600000049639'); // La Poste (a public body): INSEE lists this one, and it follows its own rule
    ok('FR', 'urssaf', '117000001234567890');
    bad('FR', 'urssaf', '11700000123456789');
  });

  it('Spain and Italy', () => {
    ok('ES', 'nif', 'B12345674');
    ok('ES', 'nif', '12345678Z');
    ok('ES', 'nif', 'X1234567L');
    bad('ES', 'nif', 'I12345674');
    bad('ES', 'nif', 'B1234567');
    ok('ES', 'ccc', '28123456789');
    ok('ES', 'ccc', '28/1234567/89');
    ok('ES', 'ccc', '011128123456789');
    bad('ES', 'ccc', '2812345678');
    ok('IT', 'codice_fiscale', '12345670017');
    ok('IT', 'codice_fiscale', 'RSSMRA85T10A562S');
    bad('IT', 'codice_fiscale', '1234567001');
    ok('IT', 'inps_matricola', '1234567890');
    bad('IT', 'inps_matricola', '123456789');
  });

  it('Poland and Switzerland', () => {
    ok('PL', 'nip', '1234563218');
    ok('PL', 'nip', '123-456-32-18');
    bad('PL', 'nip', '1234563217');
    ok('PL', 'regon', '123456785');
    ok('PL', 'regon', '12345678512347');
    bad('PL', 'regon', '1234567890');
    ok('CH', 'uid', 'CHE-123.456.788');
    ok('CH', 'uid', 'che123456788');
    bad('CH', 'uid', 'CHE-123.456.789');
    expect(cleanTaxNumber('CH', 'uid', 'che123456788')).toBe('CHE-123.456.788');
    ok('CH', 'ahv_number', '105.123.456');
    bad('CH', 'ahv_number', '1234567890123456');
  });

  it('asks for a number that must be given, and lets an optional one stay empty', () => {
    expect(taxNumberProblem('GB', 'paye_reference', '  ')).toBe('Type the Employer PAYE reference.');
    expect(fieldOf('GB', 'pension_scheme')?.optional).toBe(true);
    expect(checkTaxNumbers('GB', { paye_reference: '123/AB456', accounts_office_reference: 'nope' })).toEqual({
      accounts_office_reference: expect.stringMatching(/13 characters/),
    });
    expect(checkTaxNumbers('GB', { paye_reference: '123/AB456', accounts_office_reference: '123PA00012345' })).toEqual({});
  });
});

describe('what the law needs', () => {
  it('names the steps of the research report, in plain words', () => {
    expect(checklistOf('GB').map((s) => s.key)).toEqual(['employer_registered', 'agent_authorised']);
    expect(checklistOf('GB')[1]!.label).toMatch(/Authorise the payroll agent with HMRC/);
    expect(checklistOf('US').some((s) => /Form 8655/.test(s.label))).toBe(true);
    expect(checklistOf('IN').some((s) => /TRACES/.test(s.label) && /every quarter/.test(s.label))).toBe(true);
    expect(checklistOf('IN').some((s) => /PF \(ECR\) and ESIC files/.test(s.label))).toBe(true);
    expect(checklistOf('FR').some((s) => /net-entreprises\.fr/.test(s.label))).toBe(true);
    expect(checklistOf('DE').some((s) => /certified/i.test(s.label) && /tax adviser/.test(s.label))).toBe(true);
  });

  it('never asks for a key or a technical step', () => {
    for (const country of TAX_COUNTRIES) {
      for (const step of checklistOf(country.code)) expect(`${step.label} ${step.why}`).not.toMatch(/api|key|token|sandbox|webhook/i);
    }
  });
});

describe('masking a saved number', () => {
  it('shows only the last characters', () => {
    expect(maskNumber('123PA00012345')).toBe('•••••••••2345');
    expect(maskNumber('123/AB456')).toBe('•••••B456');
    expect(maskNumber('1234567')).toBe('••••567');
    expect(maskNumber('1234')).toBe('••••');
    expect(maskNumber('')).toBe('');
  });
});
