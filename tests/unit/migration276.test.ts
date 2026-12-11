// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REPLY_LABELS } from "../../api/_automation/shared/replyLabels";

/**
 * supabase/migrations/276_email_reply_labels.sql, read as text (the owner runs
 * it by hand): one label for a reply, the words that show why a lead is hot,
 * and each workspace's switch for the AI.
 */
const raw = readFileSync(resolve(process.cwd(), "supabase/migrations/276_email_reply_labels.sql"), "utf8");
const code = raw
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n");
const flat = code.replace(/\s+/g, " ");

describe("migration 276", () => {
  it("says in plain words what it adds and that it is safe to repeat", () => {
    const head = raw.slice(0, raw.indexOf("set search_path")).toLowerCase();
    for (const word of ["safe to run more than once", "label replies with ai", "why this lead is hot", "nobody writes to these tables from a browser"]) expect(head, word).toContain(word);
  });

  it("can be run twice, and does nothing before the email tables are there", () => {
    expect(code).not.toMatch(/create table (?!if not exists)/i);
    expect(code).not.toMatch(/create index (?!if not exists)/i);
    expect(code).not.toMatch(/create function/i);
    // Each policy is dropped before it is made (one of them is made in either of two forms).
    for (const policy of new Set((flat.match(/create policy (\w+)/g) ?? []).map((m) => m.split(" ")[2]))) expect(flat).toContain(`drop policy if exists ${policy}`);
    expect(flat).toContain("to_regclass('public.email_inbox_events') is null");
    expect(flat).toContain("to_regclass('public.email_reply_texts') is null");
    expect(flat).toContain("to_regprocedure('public.can_access_email_scope(uuid, uuid)') is null");
    // The CRM's side is added only when the CRM is there, and only once.
    expect(flat).toContain("to_regclass('public.crm_email_replies') is not null and not exists (select 1 from pg_constraint where conname = 'email_reply_labels_crm_reply_fk')");
    expect(flat).toContain("notify pgrst, 'reload schema'");
  });

  it("stores exactly the eight labels, under the names the code uses", () => {
    expect(flat).toContain(`label text not null check (label in (${REPLY_LABELS.map((l) => `'${l}'`).join(", ")}))`);
    expect(flat).toContain("set_by text not null default 'ai' check (set_by in ('ai', 'person'))");
    expect(flat).toContain("quote text check (quote is null or char_length(quote) <= 500)");
    for (const column of ["reply_at timestamptz", "suppressed_at timestamptz", "labelled_at timestamptz not null default now()"]) expect(flat).toContain(column);
  });

  it("keeps one label for a reply: a campaign reply or a CRM reply, never both", () => {
    expect(flat).toContain("event_id uuid unique references public.email_inbox_events(id) on delete cascade");
    expect(flat).toContain("crm_reply_id uuid unique");
    expect(flat).toContain("(source = 'campaign' and event_id is not null and crm_reply_id is null) or (source = 'crm' and crm_reply_id is not null and event_id is null)");
    // A label goes with its reply and with its lead.
    expect(flat).toContain("foreign key (crm_reply_id) references public.crm_email_replies(id) on delete cascade");
    expect(flat).toContain("foreign key (contact_id) references public.crm_contacts(id) on delete cascade");
  });

  it("is read by the people of the workspace or of the lead, and written by nobody from a browser", () => {
    for (const table of ["email_reply_labels", "email_reply_label_settings"]) {
      expect(flat).toContain(`create table if not exists public.${table} (`);
      expect(flat).toContain(`alter table public.${table} enable row level security`);
      expect(flat).toContain(`revoke all on public.${table} from public, anon, authenticated`);
      expect(flat).toContain(`grant select on public.${table} to authenticated`);
      expect(flat).toContain(`grant all on public.${table} to service_role`);
      expect(flat).not.toMatch(new RegExp(`grant [^;]*(insert|update|delete)[^;]* on public\\.${table} to authenticated`));
    }
    expect(flat).toContain("(source = 'campaign' and public.can_access_email_scope(organization_id, workspace_id))");
    // Whoever may see the lead may see why it is hot: the CRM's own rules decide.
    expect(flat).toContain("exists (select 1 from public.crm_contacts c where c.id = email_reply_labels.contact_id)");
    expect(flat).not.toContain("is_org_member");
    expect(flat).not.toMatch(/for (insert|update|delete|all) to authenticated/);
  });

  it("keeps the switch off until somebody turns it on, one row for a workspace", () => {
    expect(flat).toContain("workspace_id uuid primary key references public.workspaces(workspace_id) on delete cascade");
    expect(flat).toContain("enabled boolean not null default false");
    expect(flat).toContain("enabled_at timestamptz");
  });

  it("hands the server only the replies that wait: real replies with words, since the switch, with no label", () => {
    const fn = flat.slice(flat.indexOf("create or replace function public.reply_labels_waiting("));
    expect(fn).toContain("security definer");
    expect(fn).toContain("e.kind = 'reply'");
    expect(fn).toContain("e.created_at >= p_since");
    expect(fn).toContain("btrim(t.body_text) <> ''");
    expect(fn).toContain("not exists (select 1 from public.email_reply_labels l where l.event_id = e.id)");
    expect(fn).toContain("not exists (select 1 from public.email_reply_labels l where l.crm_reply_id = r.id)");
    expect(fn).toContain("revoke all on function public.reply_labels_waiting(uuid, timestamptz, integer) from public, anon, authenticated");
    expect(fn).toContain("grant execute on function public.reply_labels_waiting(uuid, timestamptz, integer) to service_role");
  });
});
