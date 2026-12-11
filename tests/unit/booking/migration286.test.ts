// @vitest-environment node
// supabase/migrations/286_booking_link_emailed.sql, read as text (the owner
// runs it by hand): one more kind of line for the Activity tab of the Booking
// page, written when somebody emails their booking link.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BOOKING_EVENT_KINDS } from "../../../src/services/supabase/crmHub/booking";

const read = (name: string): string => readFileSync(resolve(process.cwd(), "supabase/migrations", name), "utf8");
const raw = read("286_booking_link_emailed.sql");
const code = raw.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");

describe("migration 286", () => {
  it("says in plain words what it adds, and that it is safe to repeat", () => {
    const head = raw.slice(0, raw.indexOf("set search_path")).replace(/^--\s?/gm, "").replace(/\s+/g, " ").toLowerCase();
    for (const word of ["safe to run more than once", "link_emailed", "nobody's address", "emailed all the same"]) expect(head, word).toContain(word);
  });

  it("does nothing before the log is there, and takes the old list away before it puts the new one back", () => {
    expect(code).toMatch(/to_regclass\('public\.crm_booking_events'\) is null/);
    expect(code.indexOf("drop constraint")).toBeGreaterThan(-1);
    expect(code.indexOf("drop constraint")).toBeLessThan(code.indexOf("add constraint crm_booking_events_kind_check"));
    // No table, column or row is made or taken away.
    expect(code).not.toMatch(/create table|drop table|add column|drop column|delete from|insert into|update public/i);
  });

  it("allows every kind of line the app knows, the new one included", () => {
    const list = /check \(kind in \(([^)]*)\)\)/.exec(code.replace(/\s+/g, " "))?.[1] ?? "";
    const kinds = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect([...kinds].sort()).toEqual([...BOOKING_EVENT_KINDS].sort());
    expect(kinds).toContain("link_emailed");
    // Everything 284 allowed is still allowed.
    const before = /kind text not null check \(kind in \(([^)]*)\)\)/.exec(read("284_booking_page_activity_reminders.sql").replace(/\s+/g, " "))?.[1] ?? "";
    for (const m of before.matchAll(/'([a-z_]+)'/g)) expect(kinds, m[1]).toContain(m[1]);
  });
});
