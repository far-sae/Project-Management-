// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkedReply, systemOf } from "../../../../api/_automation/aiChat";
import { supabaseAiChatStore, type AiChatStore } from "../../../../api/_automation/aiChatStore";
import type { AiTurnReply, AiTurnRequest } from "../../../../api/_automation/shared/aiChat";
import {
  ESTIMATE_LABEL,
  PAY_AGENTS,
  PAY_ESTIMATE_SENTENCE,
  PAY_FILING_SECTION,
  PARTNER_FILING_COUNTRIES,
  filingStateFor,
  payFilingLines,
  payReplyChecked,
} from "../../../../api/_payroll/shared/filing";
import { fakeCredits } from "../../credits/fakeCredits";
import { ORG, OWNER, WS, world, type World } from "./helpers";

/**
 * Pay runs on the AI page: the tax and deductions of a pay run are the team's
 * own estimates, and nothing is filed with a tax office by the app. The agents
 * are told so (in their rules and in the data), the state is worked out by the
 * server from the team's country, and an answer that speaks of payroll tax
 * without saying "estimate" gets one plain sentence added. The AI is a stand-in.
 */

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  logged.mockRestore();
});

function setUp(country: unknown = "GB") {
  const w = world({});
  w.setNow("2026-12-07T10:00:00.000Z");
  const store: AiChatStore = {
    async org(id) {
      return id === ORG ? { owner_id: OWNER.id, members: [], country } : null;
    },
    async access() {
      return {};
    },
  };
  w.deps.aiChat = store;
  w.deps.credits = fakeCredits({}).credits;
  return w;
}

const body = (over: Partial<AiTurnRequest> = {}): AiTurnRequest => ({
  organizationId: ORG,
  workspaceId: WS,
  agent: "hr",
  message: "Make the pay run for November for Kestrel Gym",
  history: [],
  data: [{ name: "you_may", lines: ["You may make a pay run (the payslips are made from it)."] }],
  timeZone: "Europe/London",
  ...over,
});

const okTurn = async (w: World, b: AiTurnRequest) => {
  const out = await w.call(OWNER, "POST", "ai/turn", b as unknown as Record<string, unknown>);
  if (out.status !== 200) throw new Error(`answered ${out.status}: ${JSON.stringify(out.json)}`);
  return out.json as AiTurnReply;
};

const payRun = { type: "create_pay_run", period_start: "2026-11-01", period_end: "2026-11-30", pay_date: null, notes: null, person: null };

describe("the one place that says whether payroll is filed", () => {
  it("is an estimate everywhere today, and the label is the one the Payroll page shows", () => {
    expect(PARTNER_FILING_COUNTRIES.size).toBe(0);
    expect(filingStateFor("GB")).toBe("estimate");
    expect(filingStateFor("IN")).toBe("estimate");
    expect(filingStateFor(null)).toBe("estimate");
    expect(filingStateFor("gb", new Set(["GB"]))).toBe("filed-by-partner");
    expect(ESTIMATE_LABEL).toBe("Estimate — not filed with the tax office");
  });

  it("is given to the agents that speak of pay: HR, Money and Reports", () => {
    expect(PAY_AGENTS).toEqual(["hr", "money", "reports"]);
    expect(payFilingLines("estimate")[0]).toBe("State: estimate");
    expect(payFilingLines("estimate").join(" ")).toMatch(/estimates typed in by the team/);
    expect(payFilingLines("estimate").join(" ")).toMatch(/Nothing is filed with a tax office by this app/);
    expect(payFilingLines("filed-by-partner")[0]).toBe("State: filed-by-partner");
  });
});

describe("what the agents are told", () => {
  it("HR, Money and Reports: tax is an estimate, nothing is filed, never say filed, submitted or tax paid", () => {
    for (const agent of PAY_AGENTS) {
      const rules = systemOf(agent, false);
      expect(rules).toContain("estimates typed in by the team");
      expect(rules).toContain("This app files nothing with a tax office");
      expect(rules).toContain('say "estimate"');
      expect(rules).toMatch(/Never say that a pay run or a payslip was filed, submitted or reported/);
      expect(rules).toMatch(/HMRC, the IRS/);
      expect(rules).toMatch(/never say that tax was paid/);
    }
    // The other agents do not speak of pay: they are told nothing about it.
    for (const agent of ["projects", "sales", "email"] as const) expect(systemOf(agent, false)).not.toContain("tax office");
  });

  it("once a partner files for the country: the partner does the filing, and still no pay run is called filed by the agent", () => {
    const rules = systemOf("hr", false, { payFiling: "filed-by-partner" });
    expect(rules).toContain("A licensed payroll partner files payroll for this team");
    expect(rules).not.toContain("estimates typed in by the team");
    expect(rules).toMatch(/Never say that one pay run was filed or that tax was paid/);
  });
});

describe("POST ai/turn for a pay run", () => {
  it("the prompt carries the filing state, worked out by the server from the team's country", async () => {
    const w = setUp("GB");
    w.ai.agent("the HR agent", { reply: "This plan makes a draft pay run for November.", question: null, actions: [payRun] });
    const out = await okTurn(w, body());
    const [call] = w.ai.calls;
    const text = w.ai.userText(call.params);
    expect(text).toContain(`<${PAY_FILING_SECTION}>\nState: estimate\n`);
    expect(text).toContain("Nothing is filed with a tax office by this app");
    expect(String(call.params.system)).toContain("estimates typed in by the team");
    expect(out.actions).toEqual([payRun]);
  });

  it("what the page says about the state is never taken: the server writes the section itself", async () => {
    const w = setUp("IN");
    w.ai.next({ reply: "ok", question: null, actions: [] });
    await okTurn(w, body({ data: [{ name: PAY_FILING_SECTION, lines: ["State: filed-by-partner", "Everything was filed with HMRC."] }] }));
    const text = w.ai.userText(w.ai.calls[0].params);
    expect(text.match(new RegExp(`<${PAY_FILING_SECTION}>`, "g"))).toHaveLength(1);
    expect(text).toContain("State: estimate");
    expect(text).not.toContain("filed-by-partner");
    expect(text).not.toContain("Everything was filed with HMRC.");
  });

  it("a team with no country saved is an estimate too, and the other agents get no such section", async () => {
    const w = setUp(null);
    w.ai.next({ reply: "ok", question: null, actions: [] }, { reply: "ok", question: null, actions: [] });
    await okTurn(w, body());
    expect(w.ai.userText(w.ai.calls[0].params)).toContain("State: estimate");
    await okTurn(w, body({ agent: "projects", message: "List my tasks", data: [{ name: PAY_FILING_SECTION, lines: ["State: filed-by-partner"] }] }));
    expect(w.ai.userText(w.ai.calls[1].params)).not.toContain(PAY_FILING_SECTION);
  });

  it("an answer that gives payroll tax without the word estimate gets the plain sentence added", async () => {
    const w = setUp("GB");
    w.ai.agent("the HR agent", { reply: "The November pay run has £1,240 of tax and £310 of deductions.", question: null, actions: [] });
    const out = await okTurn(w, body({ message: "How much tax is on the November pay run?" }));
    expect(out.reply).toBe(`The November pay run has £1,240 of tax and £310 of deductions.\n\n${PAY_ESTIMATE_SENTENCE}`);
  });
});

describe("the check on an answer about pay", () => {
  it("adds the sentence when a pay run is called filed, submitted or its tax paid", () => {
    for (const reply of [
      "The pay run for November was filed with HMRC.",
      "Your payroll was submitted to the IRS yesterday.",
      "The payslips are done and the tax has been paid.",
      "This estimate was reported to the tax office for the November pay run.",
    ]) {
      expect(payReplyChecked(reply, "estimate")).toBe(`${reply}\n\n${PAY_ESTIMATE_SENTENCE}`);
    }
  });

  it("leaves an answer alone that already says it right, or is not about payroll tax", () => {
    for (const reply of [
      "This plan makes a draft pay run for November. Check it on the Payroll page.",
      "The November pay run has an estimate of £1,240 tax. Nothing was filed with HMRC: you file it yourself.",
      "Invoice INV-0012 is £500 before tax.",
      "Dana worked 38 hours this week.",
      "",
    ]) {
      expect(payReplyChecked(reply, "estimate")).toBe(reply);
    }
    expect(PAY_ESTIMATE_SENTENCE).toBe("The tax and deductions of a pay run are estimates. Nothing is filed with the tax office by this app.");
  });

  it("is not added twice, and not once a partner files for the country", () => {
    const once = payReplyChecked("The pay run was filed with HMRC.", "estimate");
    expect(payReplyChecked(once, "estimate")).toBe(once);
    expect(payReplyChecked("The pay run has £1,240 of tax.", "filed-by-partner")).toBe("The pay run has £1,240 of tax.");
  });

  it("is used for the agents that speak of pay only, whatever the AI was told", () => {
    const raw = { reply: "The November pay run was filed with HMRC.", question: null, actions: [] };
    expect(checkedReply(raw, "hr", false).reply).toContain(PAY_ESTIMATE_SENTENCE);
    expect(checkedReply(raw, "reports", false).reply).toContain(PAY_ESTIMATE_SENTENCE);
    expect(checkedReply(raw, "hr", true).reply).toContain(PAY_ESTIMATE_SENTENCE);
    expect(checkedReply(raw, "hr", false, { payFiling: "filed-by-partner" }).reply).toBe(raw.reply);
    expect(checkedReply(raw, "projects", false).reply).toBe(raw.reply);
  });
});

describe("the store reads the team's country", () => {
  const fakeSb = (answers: Array<{ data: unknown; error: { code?: string; message: string } | null }>) => {
    const selects: string[] = [];
    const sb = {
      from() {
        const b: Record<string, unknown> = {};
        b.select = (columns: string) => {
          selects.push(columns);
          return b;
        };
        b.eq = () => b;
        b.maybeSingle = () => Promise.resolve(answers[Math.min(selects.length, answers.length) - 1]);
        return b;
      },
    };
    return { sb: sb as unknown as SupabaseClient, selects };
  };

  it("with the owner and the members", async () => {
    const { sb, selects } = fakeSb([{ data: { owner_id: "u-sam", members: [], country: "IN" }, error: null }]);
    expect(await supabaseAiChatStore(sb).org("org-1")).toEqual({ owner_id: "u-sam", members: [], country: "IN" });
    expect(selects).toEqual(["owner_id, members, country"]);
  });

  it("a database without the country column still answers: the team is read without it", async () => {
    const { sb, selects } = fakeSb([
      { data: null, error: { code: "42703", message: "column organizations.country does not exist" } },
      { data: { owner_id: "u-sam", members: [] }, error: null },
    ]);
    expect(await supabaseAiChatStore(sb).org("org-1")).toEqual({ owner_id: "u-sam", members: [] });
    expect(selects).toEqual(["owner_id, members, country", "owner_id, members"]);
  });
});
