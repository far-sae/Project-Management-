// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * supabase/migrations/236_crm_email_replies.sql, read as text (the owner runs
 * it by hand): answers to an email sent from a lead's page are kept for the
 * CRM, apart from the Email area's replies, and put on the lead's timeline.
 */
const raw = readFileSync(resolve(process.cwd(), "supabase/migrations/236_crm_email_replies.sql"), "utf8");
const code = raw
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n");
const flat = code.replace(/\s+/g, " ");
const fn = flat.slice(flat.indexOf("create or replace function public.record_crm_reply("));

describe("migration 236", () => {
  it("says in plain words what it adds and that it is safe to repeat", () => {
    const head = raw.slice(0, raw.indexOf("set search_path")).toLowerCase();
    for (const word of ["safe to run more than once", "crm inbox", "lead's timeline", "email area"]) expect(head, word).toContain(word);
  });

  it("can be run twice, and does nothing before the CRM and the email tables are there", () => {
    expect(code).not.toMatch(/create table (?!if not exists)/i);
    expect(code).not.toMatch(/create index (?!if not exists)/i);
    expect((flat.match(/create policy (\w+)/g) ?? []).length).toBe((flat.match(/drop policy if exists (\w+)/g) ?? []).length);
    expect(flat).toContain("to_regclass('public.crm_contacts') is null");
    expect(flat).toContain("to_regclass('public.email_accounts') is null");
    expect(flat).toContain("to_regprocedure('public.can_access_crm_scope(uuid, uuid)') is null");
    expect(flat).toContain("notify pgrst, 'reload schema'");
  });

  it("keeps the two tables apart from the Email area's own, readable by the organisation only, written by nobody from a browser", () => {
    for (const table of ["crm_lead_emails", "crm_email_replies"]) {
      expect(flat).toContain(`create table if not exists public.${table} (`);
      expect(flat).toContain(`alter table public.${table} enable row level security`);
      expect(flat).toContain(`revoke all on public.${table} from public, anon, authenticated`);
      expect(flat).toContain(`grant select on public.${table} to authenticated`);
      expect(flat).toContain(`grant all on public.${table} to service_role`);
    }
    // Like every other CRM table (165): only people who can open that workspace.
    expect(flat).toContain("using (public.can_access_crm_scope(organization_id, workspace_id))");
    expect(flat).not.toContain("is_org_member");
    // A workspace that shows each person only their own leads (198) hides these too.
    expect(flat).toContain("as restrictive for select to authenticated");
    expect(flat).toContain("public.crm_sees_all(organization_id, workspace_id)");
    // Erasing a lead takes its emails and answers with it.
    expect(flat).toMatch(/contact_id uuid not null references public\.crm_contacts\(id\) on delete cascade/);
    expect(flat).not.toMatch(/alter table public\.email_messages/);
    expect(flat).not.toMatch(/record_inbox_result/);
  });

  it("records an answer once, only the first, against the newest lead email to that address", () => {
    expect(fn).toContain("returns uuid language plpgsql security definer set search_path = public, pg_catalog");
    expect(fn).toContain("order by e.sent_at desc limit 1");
    expect(fn).toContain("set replied_at = p_at where e.id = v_email_id and e.replied_at is null");
    expect(fn).toMatch(/if not found then return null; end if;/);
    expect(flat).toContain("unique (lead_email_id)");
    expect(flat).toContain("revoke all on function public.record_crm_reply(uuid, text, timestamptz, text, text) from public, anon, authenticated");
    expect(flat).toContain("grant execute on function public.record_crm_reply(uuid, text, timestamptz, text, text) to service_role");
  });

  it("puts the answer on the lead's timeline as a real reply, and stops sequences to that person", () => {
    expect(fn).toContain("insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)");
    expect(fn).toContain("'Replied to “' || v_subject || '”'");
    expect(fn).toContain("'direction', 'in'");
    expect(fn).not.toContain("'automation'");
    expect(fn).toContain("to_regprocedure('public.stop_enrollments_for_address(uuid, text, text)') is not null");
    expect(fn).toContain("perform public.stop_enrollments_for_address(v_org, p_address, 'replied')");
  });
});
