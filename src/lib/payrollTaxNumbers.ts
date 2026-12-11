// The legal numbers of an employer, by country: what is asked for, where the
// employer finds each number, the check of its format, and the list of steps
// the law leaves to the employer.
//
// A format check is strict only where an official source states the format
// (the source is named next to each check; all were read on 11 December
// 2026). Where no official source states it, the check only looks at the
// length and the kind of characters, and the comment says so.
//
// The steps under "What the law needs from you" come from the research report
// (reports/Payroll tax APIs by country.md, "What the law always leaves to the
// customer"). They are business steps. None is a key or a technical step.
import { countryName } from '@/lib/countries';

export type TaxCountry = 'GB' | 'US' | 'IN' | 'IE' | 'DE' | 'FR' | 'NL' | 'ES' | 'IT' | 'PL' | 'CH';

/** The countries an employer can be set up in, in the order they are offered. */
export const TAX_COUNTRIES: Array<{ code: TaxCountry; name: string }> = (
  ['GB', 'US', 'IN', 'IE', 'DE', 'FR', 'NL', 'ES', 'IT', 'PL', 'CH'] as const
).map((code) => ({ code, name: countryName(code) }));

export const isTaxCountry = (value: unknown): value is TaxCountry => TAX_COUNTRIES.some((c) => c.code === value);

export interface TaxField {
  key: string;
  label: string;
  /** Where the employer finds the number, in one line. */
  where: string;
  /** A made-up number with the right format. */
  example: string;
  optional?: boolean;
  /** What was typed, as it is kept: trimmed, in capitals, in the usual writing of the number. */
  clean: (raw: string) => string;
  /** What is wrong with a cleaned number, or null. Never called with an empty one. */
  problem: (value: string) => string | null;
}

const upper = (raw: string): string => raw.trim().toUpperCase();
/** Capitals, without spaces. */
const tight = (raw: string): string => upper(raw).replace(/\s+/g, '');
/** Only the letters and digits. */
const bare = (raw: string): string => upper(raw).replace(/[^A-Z0-9]/g, '');
const digits = (raw: string): string => raw.replace(/\D/g, '');
const matches = (pattern: RegExp, message: string) => (value: string): string | null => (pattern.test(value) ? null : message);
/** A check that only looks at length and characters: no official format was found for the number. */
const loose = (max: number, message: string) => matches(new RegExp(`^[A-Z0-9][A-Z0-9 ./-]{0,${max - 1}}$`), message);

/** The Luhn check (INSEE: "le résultat obtenu est un multiple de 10"). */
const luhn = (number: string): boolean => {
  let sum = 0;
  for (let i = 0; i < number.length; i++) {
    let d = Number(number[number.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
};

/** The "elfproef" of the nine digits of a Dutch BSN / RSIN. */
const elfproef = (nine: string): boolean => {
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(nine[i]) * (9 - i);
  sum -= Number(nine[8]);
  return sum % 11 === 0;
};

const FIELDS: Record<TaxCountry, TaxField[]> = {
  GB: [
    {
      // HMRC design patterns, "Employer PAYE reference": "3 numbers, a forward slash (/), between 1 and 10
      // characters, which can be letters and numbers". https://design.tax.service.gov.uk/hmrc-design-patterns/employer-paye-reference/
      key: 'paye_reference', label: 'Employer PAYE reference', example: '123/AB456', clean: tight,
      where: 'On the letter HMRC sent you when you registered as an employer.',
      problem: matches(/^\d{3}\/[A-Z0-9]{1,10}$/, 'A PAYE reference is 3 numbers, a slash, then up to 10 letters and numbers, like 123/AB456.'),
    },
    {
      // HMRC design patterns, "Accounts Office reference": "3 numbers, 'P', a letter, 8 numbers or 7 numbers and an 'X'".
      // https://design.tax.service.gov.uk/hmrc-design-patterns/accounts-office-reference/
      key: 'accounts_office_reference', label: 'Accounts Office reference', example: '123PA00012345', clean: tight,
      where: 'On letters from HMRC about PAYE, and in your HMRC online account.',
      problem: matches(/^\d{3}P[A-Z]\d{7}[0-9X]$/, 'An Accounts Office reference has 13 characters, like 123PA00012345.'),
    },
    {
      // Not verified: the reference an employer holds (the "employer pension scheme reference") has no official
      // format; each pension provider writes its own. Only length and characters are checked.
      key: 'pension_scheme', label: 'Pension scheme reference', example: 'EMP000123456', optional: true, clean: upper,
      where: 'On letters from your workplace pension provider. Leave it empty if you have no scheme yet.',
      problem: loose(40, 'Use letters and numbers only, up to 40 characters.'),
    },
  ],
  US: [
    {
      // IRS, Internal Revenue Manual 21.7.13.2.4: "The system assigns a nine-digit EIN in the format NN-NNNNNNN."
      // https://www.irs.gov/irm/part21/irm_21-007-013r . The same manual lists prefixes that are no longer given out,
      // but says businesses with them "may still be in business", so a prefix is not refused here.
      key: 'ein', label: 'EIN (Employer Identification Number)', example: '12-3456789',
      clean: (raw) => {
        const d = digits(raw);
        return d.length === 9 && /^[\d\s-]+$/.test(raw.trim()) ? `${d.slice(0, 2)}-${d.slice(2)}` : raw.trim();
      },
      where: 'On the notice the IRS sent when you applied for it (CP 575).',
      problem: matches(/^\d{2}-\d{7}$/, 'An EIN is 9 numbers, written like 12-3456789.'),
    },
  ],
  IN: [
    {
      // Income Tax Department: TAN "is a 10-digit alpha-numeric number" (incometax.gov.in, "Know TAN details").
      // The make-up of 4 letters, 5 numbers, 1 letter is the department's own example (DELM12345L).
      key: 'tan', label: 'TAN', example: 'DELK12345B', clean: tight,
      where: 'On your TAN allotment letter, and on your TDS challans and Form 16.',
      problem: matches(/^[A-Z]{4}\d{5}[A-Z]$/, 'A TAN is 4 letters, 5 numbers and 1 letter, like DELK12345B.'),
    },
    {
      // TRACES (Income Tax Department), PAN FAQ: "AAAAA9999A. First five characters are letters, next four are
      // numerals, last is a character letter"; the fourth is one of C, P, H, F, A, T, B, L, J, G.
      // https://traces61contents.tdscpc.gov.in/en/faq-general-pan.html
      key: 'pan', label: 'PAN of the business', example: 'AAKCK1234F', clean: tight,
      where: 'On the PAN card or e-PAN of the business.',
      problem: (value) => {
        if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(value)) return 'A PAN is 5 letters, 4 numbers and 1 letter, like AAKCK1234F.';
        return 'CPHFATBLJG'.includes(value[3]!) ? null : 'The fourth letter of a PAN is one of C, P, H, F, A, T, B, L, J or G.';
      },
    },
    {
      // Partly verified: EPFO's own search page asks for the "establishment code number (only 7 digits)". The long
      // writing (2 letters for the region, 3 for the office, 7 numbers, 3 more) could not be read on an official
      // page, so the check only asks for letters and numbers with at least those 7 numbers.
      key: 'epf_code', label: 'EPF establishment code', example: 'MHBAN0012345000', clean: bare,
      where: 'In your EPFO employer portal, and on every ECR challan.',
      problem: (value) => (value.length <= 20 && digits(value).length >= 7 ? null : 'An EPF establishment code has at least 7 numbers, like MHBAN0012345000.'),
    },
    {
      // ESIC's own FAQ calls it "a 17 digit unique identification number" (seen as a search result of
      // esic.gov.in; the site itself refused the visit). How the 17 numbers are split is not checked.
      key: 'esic_code', label: 'ESIC employer code', example: '31000123450001001', clean: bare,
      where: 'On your ESIC registration letter (Form C-11) and on your ESIC challans.',
      problem: matches(/^\d{17}$/, 'An ESIC employer code is 17 numbers.'),
    },
    {
      // Professional tax is a tax of some states only, each with its own numbers: nothing official states one format.
      key: 'pt_state', label: 'Professional tax: state', example: 'Maharashtra', optional: true, clean: (raw) => raw.trim().replace(/\s+/g, ' '),
      where: 'Only if your state has professional tax: the state you are registered in.',
      problem: matches(/^[A-Za-z][A-Za-z .&-]{1,39}$/, 'Type the name of the state.'),
    },
    {
      // Not verified: every state writes its own professional tax numbers. Only length and characters are checked.
      key: 'pt_number', label: 'Professional tax: number', example: '27123456789P', optional: true, clean: upper,
      where: 'On your professional tax registration certificate from the state.',
      problem: loose(30, 'Use letters and numbers only, up to 30 characters.'),
    },
  ],
  IE: [
    {
      // Revenue (PAYE Modernisation workshop, 21 June 2017): "7 digits (including leading zeros) followed by either
      // 1 or 2 letters". Revenue also runs a check of the letter, but does not publish how, so it is not done here.
      // https://www.revenue.ie/en/corporate/documents/consultations/paye-modernisation/summary-findings/psda-presentation-210617.pdf
      key: 'employer_number', label: 'Employer registered number', example: '1234567T', clean: tight,
      where: 'On the letter Revenue sent to confirm you are registered as an employer, and in ROS.',
      problem: matches(/^\d{7}[A-Z]{1,2}$/, 'An employer registered number is 7 numbers and 1 or 2 letters, like 1234567T.'),
    },
  ],
  DE: [
    {
      // ELSTER, "Prüfung der Steuer- und Steueridentifikationsnummer": 13 numbers in the federal writing, 10 or 11 in
      // the writing of a state (with "/" or spaces). Some offices print fewer, so 8 to 11 are taken. The check
      // number differs by state and is not checked. https://download.elster.de/download/schnittstellen/Pruefung_der_Steuer_und_Steueridentifikatsnummer.pdf
      key: 'steuernummer', label: 'Steuernummer', example: '12/345/67890', clean: (raw) => raw.trim().replace(/\s+/g, ' '),
      where: 'On any letter or tax assessment from your Finanzamt.',
      problem: (value) => {
        const d = digits(value);
        return /^[\d /]+$/.test(value) && ((d.length >= 8 && d.length <= 11) || d.length === 13)
          ? null : 'A Steuernummer has 10 or 11 numbers (like 12/345/67890), or 13 in the federal writing.';
      },
    },
    {
      // Bundesagentur für Arbeit: "Die Betriebsnummer ... besteht aus 8 Ziffern."
      // https://www.arbeitsagentur.de/unternehmen/betriebsnummern-service/alles-wichtige/beantragung
      key: 'betriebsnummer', label: 'Betriebsnummer', example: '12345678', clean: bare,
      where: 'On the letter from the Betriebsnummern-Service of the Bundesagentur für Arbeit.',
      problem: matches(/^\d{8}$/, 'A Betriebsnummer is 8 numbers.'),
    },
  ],
  FR: [
    {
      // INSEE: 14 numbers (SIREN 9 + NIC 5), right when the Luhn sum is a multiple of 10. https://xml.insee.fr/schema/siret.html
      // La Poste (SIREN 356000000) is the known exception: its numbers add up to a multiple of 5 instead.
      key: 'siret', label: 'SIRET', example: '50123456700011', clean: bare,
      where: 'On your INSEE certificate ("avis de situation Sirene") or your Kbis.',
      problem: (value) => {
        if (!/^\d{14}$/.test(value)) return 'A SIRET is 14 numbers.';
        const laPoste = value.startsWith('356000000') && [...value].reduce((n, c) => n + Number(c), 0) % 5 === 0;
        return luhn(value) || laPoste ? null : 'This SIRET does not pass its own check. Look at the numbers again.';
      },
    },
    {
      // URSSAF: "Le compte Urssaf est composé de 18 chiffres".
      // https://www.urssaf.fr/accueil/services/services-tiers-declarants/service-expert-comptable/ajout_suppression_client_EC.html
      key: 'urssaf', label: 'URSSAF account number', example: '117000001234567890', clean: bare,
      where: 'On your last URSSAF notice or certificate, and in your URSSAF online account.',
      problem: matches(/^\d{18}$/, 'An URSSAF account number is 18 numbers.'),
    },
  ],
  NL: [
    {
      // Belastingdienst, "Gegevens aangifte loonheffingen 2025": the BSN/RSIN (9 numbers, which pass the
      // "elfproef"), the capital L, and a number from 01 to 99.
      // https://download.belastingdienst.nl/belastingdienst/docs/gegevens_aangifte_loonheffingen_2025_lh9861t51fd.pdf
      key: 'loonheffingennummer', label: 'Loonheffingennummer', example: '123456782L01', clean: bare,
      where: 'On the letter the Belastingdienst sent after you registered as an employer.',
      problem: (value) => {
        if (!/^\d{9}L(0[1-9]|[1-9]\d)$/.test(value)) return 'A loonheffingennummer is 9 numbers, the letter L and 2 numbers, like 123456782L01.';
        return elfproef(value.slice(0, 9)) ? null : 'The first 9 numbers do not pass their own check. Look at them again.';
      },
    },
  ],
  ES: [
    {
      // BOE (Real Decreto 1065/2007) and the Agencia Tributaria: 9 characters. A company: a letter, 7 numbers, a
      // check character. A person: 8 numbers and a letter (DNI), or X/Y/Z (or K/L/M), 7 numbers and a letter.
      // The check character itself is not checked: its rule was not read on an official page.
      // https://www.boe.es/buscar/act.php?id=BOE-A-2008-3580
      key: 'nif', label: 'NIF', example: 'B12345674', clean: bare,
      where: 'On your tax identification card from the Agencia Tributaria (or your DNI / NIE if you are self-employed).',
      problem: matches(/^([ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]|\d{8}[A-Z]|[XYZKLM]\d{7}[A-Z])$/, 'A NIF has 9 characters, like B12345674.'),
    },
    {
      // Seguridad Social: province (2 numbers) and number (9 numbers), 11 in all; 15 when the regime (4) is written
      // in front. The two check numbers are not checked: their rule was not read on an official page.
      key: 'ccc', label: 'CCC (Código de Cuenta de Cotización)', example: '28123456789', clean: bare,
      where: 'On the registration letter from the Tesorería General de la Seguridad Social, and in Sistema RED.',
      problem: matches(/^(\d{11}|\d{15})$/, 'A CCC is 11 numbers (15 with the regime in front).'),
    },
  ],
  IT: [
    {
      // Agenzia delle Entrate: "persona fisica ... alfanumerico di 16 caratteri"; "persona non fisica ... numerico di
      // 11 caratteri". The check character is not checked.
      // https://www.agenziaentrate.gov.it/portale/web/guest/caratteristiche-della-fornitura-dei-dati-in-via-telematica
      key: 'codice_fiscale', label: 'Codice fiscale', example: '12345670017', clean: bare,
      where: 'On the certificate from the Agenzia delle Entrate, or on your visura camerale.',
      problem: matches(/^(\d{11}|[A-Z0-9]{15}[A-Z])$/, 'A codice fiscale is 11 numbers for a company, or 16 letters and numbers for a person.'),
    },
    {
      // INPS: the matricola "è composto da una sequenza numerica di dieci cifre".
      key: 'inps_matricola', label: 'INPS matricola', example: '1234567890', clean: bare,
      where: 'On the registration notice from INPS, and in your Cassetto previdenziale.',
      problem: matches(/^\d{10}$/, 'An INPS matricola is 10 numbers.'),
    },
  ],
  PL: [
    {
      // OECD / Ministry of Finance TIN sheet for Poland: 10 numbers; the last is the sum of the first nine times
      // the weights 6, 5, 7, 2, 3, 4, 5, 6, 7, modulo 11. https://www.oecd.org/content/dam/oecd/en/topics/policy-issue-focus/aeoi/poland-tin.pdf
      key: 'nip', label: 'NIP', example: '1234563218', clean: bare,
      where: 'On the confirmation from your tax office, or on your CEIDG / KRS extract.',
      problem: (value) => {
        if (!/^\d{10}$/.test(value)) return 'A NIP is 10 numbers.';
        const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7];
        const sum = weights.reduce((n, w, i) => n + w * Number(value[i]), 0) % 11;
        return sum === Number(value[9]) ? null : 'This NIP does not pass its own check. Look at the numbers again.';
      },
    },
    {
      // ZUS gives no number of its own: it knows a payer by the NIP and the REGON, which has "9 lub 14 znaków"
      // (ZUS, form ZFA). The check number of the REGON is not checked. https://www.zus.pl/documents/10182/167567/ZUS_ZFA.pdf
      key: 'regon', label: 'REGON (ZUS payer)', example: '123456785', clean: bare,
      where: 'On your REGON certificate or your CEIDG / KRS extract. ZUS knows you by your NIP and REGON.',
      problem: matches(/^(\d{9}|\d{14})$/, 'A REGON is 9 numbers (14 for a local unit).'),
    },
  ],
  CH: [
    {
      // Federal Statistical Office (UID): CHE-999.999.99C, where C is a check number (modulo 11, weights
      // 5, 4, 3, 2, 7, 6, 5, 4). https://www.oecd.org/content/dam/oecd/en/topics/policy-issue-focus/aeoi/switzerland-tin.pdf
      key: 'uid', label: 'UID', example: 'CHE-123.456.788',
      clean: (raw) => {
        const d = digits(raw);
        return /^CHE/i.test(raw.trim()) && d.length === 9 ? `CHE-${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}` : upper(raw);
      },
      where: 'On the letter from the Federal Statistical Office, or look your business up on uid.admin.ch.',
      problem: (value) => {
        const found = /^CHE-(\d{3})\.(\d{3})\.(\d{3})$/.exec(value);
        if (!found) return 'A UID is written like CHE-123.456.788.';
        const d = `${found[1]}${found[2]}${found[3]}`;
        const weights = [5, 4, 3, 2, 7, 6, 5, 4];
        const rest = 11 - (weights.reduce((n, w, i) => n + w * Number(d[i]), 0) % 11);
        const check = rest === 11 ? 0 : rest;
        return check === Number(d[8]) ? null : 'This UID does not pass its own check. Look at the numbers again.';
      },
    },
    {
      // Federal Social Insurance Office (Wegleitung VA/IK, Rz 2307): the number "umfasst im Maximum 15 Stellen
      // (alphanumerisch)" and each compensation office writes its own. Only length and characters are checked.
      key: 'ahv_number', label: 'AHV/AVS number', example: '105.123.456', clean: upper,
      where: 'On the invoices and letters from your compensation office (Ausgleichskasse / caisse de compensation).',
      problem: (value) => (/^[A-Z0-9][A-Z0-9 ./-]*$/.test(value) && bare(value).length <= 15 ? null : 'Use letters and numbers only, up to 15 characters.'),
    },
  ],
};

export const fieldsOf = (country: string): TaxField[] => (isTaxCountry(country) ? FIELDS[country] : []);
export const fieldOf = (country: string, key: string): TaxField | undefined => fieldsOf(country).find((f) => f.key === key);

/** What was typed, as the number is kept. */
export function cleanTaxNumber(country: string, key: string, raw: string): string {
  const field = fieldOf(country, key);
  return field ? field.clean(raw ?? '') : (raw ?? '').trim();
}

/** What is wrong with one number as it was typed, or null. */
export function taxNumberProblem(country: string, key: string, raw: string): string | null {
  const field = fieldOf(country, key);
  if (!field) return null;
  const value = field.clean(raw ?? '');
  if (!value) return field.optional ? null : `Type the ${field.label}.`;
  return field.problem(value);
}

/** What is wrong with the numbers of one employer, by field. Empty when all is well. */
export function checkTaxNumbers(country: string, numbers: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of fieldsOf(country)) {
    const problem = taxNumberProblem(country, field.key, numbers[field.key] ?? '');
    if (problem) out[field.key] = problem;
  }
  return out;
}

// ── United States: one row for each state the employer has staff in ────────

/** The states of the USA and the District of Columbia. */
export const US_STATES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN',
  'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA',
  'WV', 'WI', 'WY',
];

export interface UsStateRow {
  state: string;
  /** The state's withholding tax account number. */
  taxId: string;
  /** The state's unemployment insurance account number. */
  unemploymentId: string;
}

/** Where the two numbers of a state are found. */
export const US_STATE_WHERE = 'On the letters from the state’s tax office and from its unemployment insurance office.';

/**
 * What is wrong with one state's row, by field. Every state writes its own
 * numbers (California: eight numbers, "000-0000-0"; others differ), so only
 * length and characters are checked. A state with no income tax has no
 * withholding number: that one may stay empty when the other is given.
 */
export function checkStateRow(row: UsStateRow): Partial<Record<keyof UsStateRow, string>> {
  const out: Partial<Record<keyof UsStateRow, string>> = {};
  const ok = (value: string): boolean => /^[A-Z0-9][A-Z0-9 -]{0,19}$/.test(value);
  const taxId = upper(row.taxId ?? '');
  const unemploymentId = upper(row.unemploymentId ?? '');
  if (!US_STATES.includes(upper(row.state ?? ''))) out.state = 'Choose the state.';
  if (!taxId && !unemploymentId) out.taxId = 'Type at least one of the two numbers of this state.';
  else if (taxId && !ok(taxId)) out.taxId = 'Use letters, numbers and dashes only, up to 20 characters.';
  if (unemploymentId && !ok(unemploymentId)) out.unemploymentId = 'Use letters, numbers and dashes only, up to 20 characters.';
  return out;
}

export const cleanStateRow = (row: UsStateRow): UsStateRow => ({
  state: upper(row.state ?? ''), taxId: upper(row.taxId ?? ''), unemploymentId: upper(row.unemploymentId ?? ''),
});

// ── What the law needs from the employer ───────────────────────────────────

export interface LawStep {
  key: string;
  /** The step, in plain words. */
  label: string;
  /** Why it cannot be done for the employer. */
  why: string;
  /** A step that comes back (every quarter, every month): the date is the last time it was done. */
  repeats?: boolean;
}

const STEPS: Partial<Record<TaxCountry, LawStep[]>> = {
  GB: [
    {
      key: 'employer_registered', label: 'Be registered as an employer with HMRC.',
      why: 'HMRC files payroll under your own PAYE scheme. This is where the two references above come from.',
    },
    {
      key: 'agent_authorised', label: 'Authorise the payroll agent with HMRC, in your business tax account.',
      why: 'HMRC lets somebody else file for you only after you say so. Only one PAYE agent is allowed at a time, so choose between your accountant and this one.',
    },
  ],
  US: [
    {
      key: 'state_accounts', label: 'Have a tax account in each state where you have staff.',
      why: 'Payroll tax is filed and paid in your business’s name, to the IRS and to each state.',
    },
    {
      key: 'form_8655', label: 'A company officer signs IRS Form 8655 (Reporting Agent Authorization).',
      why: 'The IRS lets somebody else file and pay for you only with this form. Sign it again if the signer, the EIN, the name or the address changes.',
    },
  ],
  IN: [
    {
      key: 'pans_collected', label: 'Collect the PAN of every employee.',
      why: 'The TDS return is filed under your TAN and names each employee by PAN.',
    },
    {
      key: 'traces_code', label: 'Enter the code sent to your TRACES-registered mobile, every quarter.', repeats: true,
      why: 'The tax department releases what each quarterly TDS return needs only this way.',
    },
    {
      key: 'pf_esic_upload', label: 'Upload the PF (ECR) and ESIC files on the government portals each month, and pay there.', repeats: true,
      why: 'The portals take the files only from the employer. The files are made for you on each pay run.',
    },
  ],
  FR: [
    {
      key: 'net_entreprises', label: 'Have a net-entreprises.fr account.',
      why: 'The monthly DSN declaration is sent through that account.',
    },
  ],
  DE: [
    {
      key: 'certified_software', label: 'Use certified (ITSG) payroll software, usually through a tax adviser.',
      why: 'Only certified software may send data to the health and social insurance systems.',
    },
  ],
};

/** The steps the law leaves to an employer of the country. Empty where the report lists none. */
export const checklistOf = (country: string): LawStep[] => (isTaxCountry(country) ? STEPS[country] ?? [] : []);

// ── Showing a saved number ─────────────────────────────────────────────────

/** A saved number with only its last characters showing: the last 4 of a long one, the last 3 of a short one. */
export function maskNumber(value: string): string {
  const text = (value ?? '').trim();
  if (!text) return '';
  const shown = text.length >= 8 ? 4 : text.length >= 5 ? 3 : 0;
  return '•'.repeat(text.length - shown) + text.slice(text.length - shown);
}
