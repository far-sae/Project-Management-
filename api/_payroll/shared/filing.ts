/**
 * Is the payroll of a country only an estimate, or is it filed with the tax
 * office by a licensed payroll partner? The page and the server both read it
 * here, so there is one list of countries and one label.
 *
 * The app does not work out or file tax itself. The owner's decision (see
 * reports/Payroll tax APIs by country.md): tax is to be calculated and filed
 * by licensed payroll partners. Until a partner is connected for a country,
 * every pay run, payslip and payroll export of that country says it is an
 * estimate, and so does every AI agent that speaks of pay. When a partner is
 * connected for a country, add the country to PARTNER_FILING_COUNTRIES (or
 * pass the connected countries in) and every label and every agent follows.
 *
 * Nothing is imported here: the page (src/lib/payrollFiling.ts) and the
 * server (api/_automation/aiChat.ts) both use this file as it is.
 */

export type FilingState = "estimate" | "filed-by-partner";

/**
 * The countries (ISO codes, as the organisation's country) where a licensed
 * payroll partner is connected and files for the employer. None yet.
 */
export const PARTNER_FILING_COUNTRIES: ReadonlySet<string> = new Set<string>();

export function filingStateFor(country: string | null | undefined, connected: ReadonlySet<string> = PARTNER_FILING_COUNTRIES): FilingState {
  const code = (country ?? "").trim().toUpperCase();
  return code && connected.has(code) ? "filed-by-partner" : "estimate";
}

/** What every pay run, payslip and payroll export says while nothing is filed. */
export const ESTIMATE_LABEL = "Estimate — not filed with the tax office";

// ── the AI agents ───────────────────────────────────────────────────────────

/** The agents of the AI page that may speak of pay: HR makes pay runs; Money and Reports are asked about pay too. */
export const PAY_AGENTS: readonly string[] = ["hr", "money", "reports"];
export const speaksOfPay = (agent: string): boolean => PAY_AGENTS.includes(agent);

/** The name of the part of an agent's data that carries the filing state. */
export const PAY_FILING_SECTION = "payroll_filing";

/** The filing state as an agent reads it in its data. */
export function payFilingLines(state: FilingState): string[] {
  return state === "estimate"
    ? [
        "State: estimate",
        "The tax and deductions of every pay run and payslip are estimates typed in by the team. Nothing is filed with a tax office by this app, and no tax is paid by it.",
      ]
    : ["State: filed-by-partner", "A licensed payroll partner files payroll for this team's country."];
}

/** What an agent that may speak of pay is told, in its own rules. */
export function payFilingRule(state: FilingState): string {
  if (state === "filed-by-partner") {
    return `Pay and tax (the filing state is also in the data, in ${PAY_FILING_SECTION}): A licensed payroll partner files payroll for this team. You do not file anything and you do not know what was filed. Never say that one pay run was filed or that tax was paid: say that the payroll partner does the filing, and that the Payroll page shows it.`;
  }
  return `Pay and tax (the filing state is also in the data, in ${PAY_FILING_SECTION}): The tax and deductions of a pay run or a payslip are estimates typed in by the team. This app files nothing with a tax office and pays no tax. When you give a payroll tax or deduction number, say "estimate". Never say that a pay run or a payslip was filed, submitted or reported to a tax office (HMRC, the IRS, EPFO, ESIC or any other), and never say that tax was paid. The team files and pays it themselves.`;
}

/** The one sentence added to an answer about payroll tax that did not say it. */
export const PAY_ESTIMATE_SENTENCE = "The tax and deductions of a pay run are estimates. Nothing is filed with the tax office by this app.";

const PAY_WORDS = /\b(pay ?runs?|pay ?slips?|payroll|salar(y|ies)|wages?)\b/i;
const TAX_WORDS = /\b(tax(es|ed)?|deductions?|withh(e|o)ld\w*|paye|national insurance|provident fund|tds)\b/i;
const SAYS_ESTIMATE = /\bestimat(e|es|ed)\b/i;
/** "filed with HMRC", "submitted to the IRS", "the tax has been paid". */
const FILED_CLAIM =
  /\b(filed|submitted|reported|sent)\b[^.?!\n]{0,60}\b(hmrc|irs|tax office|tax authorit(y|ies)|revenue|epfo|esic|government)\b|\btax(es)? (was|were|is|are|has been|have been) (paid|filed|submitted)\b|\b(paid|filed) (the|your|all|all the) tax(es)?\b/i;
/** A sentence that says it was not done ("nothing was filed", "you file it yourself") claims nothing. */
const NOT_DONE = /\b(not|never|nothing|no|cannot|can't|isn't|wasn't|aren't|hasn't|haven't|don't|doesn't|didn't|won't|yourself|yourselves|themselves|still (file|pay))\b/i;

/**
 * An agent's answer, checked for pay: while payroll is an estimate, an answer
 * about pay that says something was filed or tax was paid, or that gives
 * payroll tax without the word "estimate", gets the plain sentence added. It
 * does not depend on the AI obeying its rules. Words only: nothing is removed.
 */
export function payReplyChecked(reply: string, state: FilingState): string {
  if (state !== "estimate" || !reply || !PAY_WORDS.test(reply) || reply.includes(PAY_ESTIMATE_SENTENCE)) return reply;
  const claims = reply.split(/(?<=[.?!])\s+|\n+/).some((sentence) => FILED_CLAIM.test(sentence) && !NOT_DONE.test(sentence));
  const taxUnmarked = TAX_WORDS.test(reply) && !SAYS_ESTIMATE.test(reply);
  return claims || taxUnmarked ? `${reply}\n\n${PAY_ESTIMATE_SENTENCE}` : reply;
}
