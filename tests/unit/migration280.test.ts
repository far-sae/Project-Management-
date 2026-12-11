// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { OFFER_MAX } from "../../api/_automation/shared/drafts";

/**
 * supabase/migrations/280_ai_drafts.sql, read as text (the owner runs it by
 * hand): the lead's language, the share of an A/B test that gets version B,
 * the switch of the draft check and the kept translations of replies.
 */
const read = (name: string): string => readFileSync(resolve(process.cwd(), "supabase/migrations", name), "utf8");
const raw = read("280_ai_drafts.sql");
const code = raw
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n");
const flat = code.replace(/\s+/g, " ");

describe("migration 280", () => {
  it("says in plain words what it adds and that it is safe to repeat", () => {
    // The comment as one line of text: a sentence may break anywhere.
    const head = raw.slice(0, raw.indexOf("set search_path")).replace(/^--\s?/gm, "").replace(/\s+/g, " ").toLowerCase();
    for (const word of ["safe to run more than once", "language", "version b", "check ai drafts for unsupported claims", "translation", "nobody writes to these tables from a browser"]) expect(head, word).toContain(word);
  });

  it("can be run twice, and does nothing before the tables it changes are there", () => {
    expect(code).not.toMatch(/create table (?!if not exists)/i);
    expect(code).not.toMatch(/create index (?!if not exists)/i);
    expect(code).not.toMatch(/add column (?!if not exists)/i);
    for (const policy of new Set((flat.match(/create policy (\w+)/g) ?? []).map((m) => m.split(" ")[2]))) expect(flat).toContain(`drop policy if exists ${policy}`);
    for (const constraint of flat.match(/add constraint (\w+_check)/g) ?? []) expect(flat).toContain(`drop constraint if exists ${constraint.split(" ")[2]}`);
    expect(flat).toContain("to_regclass('public.crm_contacts') is not null");
    expect(flat).toContain("to_regclass('public.email_sequence_steps') is not null");
    expect(flat).toContain("to_regclass('public.email_inbox_events') is null");
    expect(flat).toContain("to_regprocedure('public.can_access_email_scope(uuid, uuid)') is null");
    expect(flat).toContain("notify pgrst, 'reload schema'");
  });

  it("keeps the lead's language as a short code on the lead", () => {
    expect(flat).toContain("alter table public.crm_contacts add column if not exists language text");
    expect(flat).toContain("check (language is null or language ~ '^[a-z]{2,3}$')");
  });

  it("keeps the share that gets version B on the step: 1 to 99 in a hundred, or nothing for half and half", () => {
    expect(flat).toContain("alter table public.email_sequence_steps add column if not exists ab_share_b smallint");
    expect(flat).toContain("check (ab_share_b is null or ab_share_b between 1 and 99)");
  });

  it("changes one line of the function that picks A or B, and that line is really in it", () => {
    const old = /v_old text := \$o\$(.+?)\$o\$;/.exec(flat)?.[1] ?? "";
    const next = /v_new text := \$n\$(.+?)\$n\$;/.exec(flat)?.[1] ?? "";
    expect(old).not.toBe("");
    // The line as migration 255 wrote it: if that file's line were different, nothing would be changed.
    const claim = read("255_sequences_like_apollo.sql");
    expect(claim.split(old)).toHaveLength(2);
    // A step with no share set keeps its half and half, with the same people in each half as before.
    expect(next).toContain(`when st.ab_share_b is null and ${old.replace(/^when /, "")}`);
    // A share: the person's own number from 0 to 99 (never negative), under the share.
    expect(next).toContain("when st.ab_share_b is not null and (((hashtext(c.id::text || ':' || st.step_index::text) % 100) + 100) % 100) < st.ab_share_b then st.campaign_b_id");
    // Done once: a function that has the new line is left alone, and one without the old line too.
    expect(flat).toContain("pg_get_functiondef('public.claim_sequence_enrollments(integer)'::regprocedure)");
    expect(flat).toContain("if position('st.ab_share_b' in v_def) > 0 then");
    expect(flat).toContain("if position(v_old in v_def) = 0 then");
    expect(flat).toContain("execute replace(v_def, v_old, v_new)");
  });

  it("has the check on until an owner turns it off, with what the business offers", () => {
    expect(flat).toContain("create table if not exists public.email_draft_check_settings");
    expect(flat).toContain("enabled boolean not null default true");
    expect(flat).toContain(`offer text not null default '' check (char_length(offer) <= ${OFFER_MAX})`);
  });

  it("keeps one translation of a reply for a language, and it goes when the reply goes", () => {
    expect(flat).toContain("create table if not exists public.email_reply_translations");
    expect(flat).toContain("event_id uuid references public.email_inbox_events(id) on delete cascade");
    expect(flat).toContain("unique (event_id, to_language)");
    expect(flat).toContain("unique (crm_reply_id, to_language)");
    expect(flat).toContain("foreign key (crm_reply_id) references public.crm_email_replies(id) on delete cascade");
  });

  it("lets nobody write from a browser, and only the server read a translation", () => {
    for (const table of ["email_draft_check_settings", "email_reply_translations"]) {
      expect(flat).toContain(`alter table public.${table} enable row level security`);
      expect(flat).toContain(`revoke all on public.${table} from public, anon, authenticated`);
      expect(flat).toContain(`grant all on public.${table} to service_role`);
    }
    expect(flat).toContain("grant select on public.email_draft_check_settings to authenticated");
    expect(flat).not.toContain("grant select on public.email_reply_translations to authenticated");
    expect(flat).toContain("using (public.can_access_email_scope(organization_id, workspace_id))");
  });
});
