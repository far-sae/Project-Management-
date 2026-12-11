// Who has "Payroll tax and filing" (the tax numbers of the business and the
// files for the government): the rule of the screens, and the same rule in
// the database (supabase/migrations/278_payroll_tax.sql).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAYROLL_TAX_PART, payrollTaxOpen } from '@/hooks/usePayrollTaxAccess';
import { ACCESS_PARTS, OPT_IN_PARTS, partOpenFor, type AccessRole, type MemberAccess } from '@/lib/memberAccess';

/** The person as the organisation context gives them, from their role and their rows. */
const person = (role: AccessRole | 'owner', access: MemberAccess = {}) => ({
  isOwner: role === 'owner',
  isAdmin: role === 'owner' || role === 'admin',
  hrAccess: (role === 'owner' ? 'manage' : role === 'viewer' ? 'none' : access.hr === 'use' || access.hr === 'manage' ? access.hr : 'none') as 'none' | 'use' | 'manage',
  partOpen: (key: string) => (role === 'owner' ? true : partOpenFor(access, key, role)),
});

describe('the rule of the screens', () => {
  it('the part exists, needs the Payroll tab, and nobody has it until it is given', () => {
    const part = ACCESS_PARTS.find((p) => p.key === PAYROLL_TAX_PART);
    expect(part?.needs).toBe('hr_payroll');
    for (const role of ['member', 'admin', 'viewer'] as const) expect(OPT_IN_PARTS[role]).toContain(PAYROLL_TAX_PART);
  });

  it('the owner always has it', () => {
    expect(payrollTaxOpen(person('owner'))).toBe(true);
  });

  it('an admin and a member have it only when the owner gave it, with all of HR', () => {
    for (const role of ['admin', 'member'] as const) {
      expect(payrollTaxOpen(person(role)), role).toBe(false);
      expect(payrollTaxOpen(person(role, { hr: 'manage' })), `${role} with HR`).toBe(false);
      expect(payrollTaxOpen(person(role, { hr: 'manage', hr_payroll_tax: 'use' })), `${role} given`).toBe(true);
      expect(payrollTaxOpen(person(role, { hr: 'manage', hr_payroll_tax: 'manage' })), `${role} given manage`).toBe(true);
      // Without payroll there is no payroll tax either.
      expect(payrollTaxOpen(person(role, { hr: 'use', hr_payroll_tax: 'use' })), `${role} HR without pay`).toBe(false);
      expect(payrollTaxOpen(person(role, { hr_payroll_tax: 'use' })), `${role} without HR`).toBe(false);
      expect(payrollTaxOpen(person(role, { hr: 'manage', hr_payroll: 'off', hr_payroll_tax: 'use' })), `${role} Payroll tab closed`).toBe(false);
      expect(payrollTaxOpen(person(role, { hr: 'manage', hr_payroll_tax: 'off' })), `${role} closed`).toBe(false);
    }
  });

  it('a client never has it', () => {
    expect(payrollTaxOpen(person('viewer', { hr: 'manage', hr_payroll_tax: 'use' }))).toBe(false);
  });

  it('is closed where nothing is known', () => {
    expect(payrollTaxOpen(null)).toBe(false);
    expect(payrollTaxOpen(undefined)).toBe(false);
    expect(payrollTaxOpen({ isAdmin: true, hrAccess: 'manage' })).toBe(false); // no way to ask about parts
  });
});

describe('the rule of the database (migration 278)', () => {
  const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/278_payroll_tax.sql'), 'utf8');
  const fn = sql.slice(sql.indexOf('create or replace function public.has_payroll_tax_access'), sql.indexOf('revoke all on function public.has_payroll_tax_access'));

  it('lets in the owner, and a member or admin with the part, all of HR and the Payroll tab', () => {
    expect(fn).toContain('o.owner_id = auth.uid()');
    expect(fn).toMatch(/\(m->>'role'\) in \('member', 'admin'\)/);
    expect(fn).toMatch(/a\.area = 'hr_payroll_tax' and a\.level in \('use', 'manage'\)/);
    expect(fn).toMatch(/a\.area = 'hr' and a\.level = 'manage'/);
    expect(fn).toMatch(/not exists \([\s\S]*a\.area = 'hr_payroll' and a\.level = 'off'/);
    expect(fn).toContain("coalesce(m->>'status', 'active') = 'active'");
    // Nobody is let in by being an admin.
    expect(fn).not.toContain('is_org_admin_or_owner');
    expect(sql).not.toMatch(/policy[^;]*is_org_admin_or_owner/);
  });

  it('cannot be called by somebody who is not signed in', () => {
    expect(sql).toContain("revoke all on function public.has_payroll_tax_access(uuid) from public, anon");
  });

  it('puts every table behind it, for reading and for writing', () => {
    for (const table of ['payroll_tax_employers', 'payroll_india_staff', 'payroll_india_figures']) {
      expect(sql).toContain(`alter table public.${table} enable row level security`);
      expect(sql).toContain(`revoke all on public.${table} from public, anon`);
      for (const policy of ['read', 'add', 'change', 'remove']) {
        const at = sql.indexOf(`create policy ${table}_${policy} on public.${table}`);
        expect(at, `${table}_${policy}`).toBeGreaterThan(-1);
        expect(sql.slice(at, at + 400)).toContain('public.has_payroll_tax_access(organization_id)');
      }
    }
  });

  it('keeps an employer to a workspace of the same organisation, and an Org admin to their workspaces', () => {
    expect(sql).toContain('unique (organization_id, workspace_id, country)');
    expect(sql).toMatch(/payroll_tax_employers_add[\s\S]*?w\.workspace_id = payroll_tax_employers\.workspace_id and w\.organization_id = payroll_tax_employers\.organization_id/);
    expect(sql).toContain("v_fence := ' and public.admin_fence(organization_id, workspace_id)'");
    expect(sql).toContain("v_person := ' and public.admin_reaches_person(organization_id, user_id)'");
  });

  it('hangs India figures only on a payslip of the same organisation, run and person', () => {
    expect(sql).toMatch(/i\.item_id = payroll_india_figures\.item_id and i\.organization_id = payroll_india_figures\.organization_id\s+and i\.run_id = payroll_india_figures\.run_id and i\.user_id = payroll_india_figures\.user_id/);
  });

  it('writes an audit line for every change, with the names of the fields and never the numbers', () => {
    expect(sql).toContain('create trigger payroll_tax_employers_audit after insert or update or delete on public.payroll_tax_employers');
    const audit = sql.slice(sql.indexOf('create or replace function public.payroll_tax_audit()'), sql.indexOf('revoke all on function public.payroll_tax_audit()'));
    expect(audit).toContain('insert into public.security_audit_log');
    expect(audit).toContain("'number:' || k.key");
    expect(audit).not.toMatch(/'numbers', (new|old|v_row)\.numbers/);
    expect(audit).not.toMatch(/to_jsonb\((new|old|v_row)\)/);
    // Who and when is set by the database, not by the browser.
    expect(sql).toContain('new.updated_by := auth.uid()');
  });

  it('can be run more than once, and changes nothing before the tables it needs', () => {
    expect(sql).toContain("if to_regclass('public.organizations') is null");
    expect(sql).not.toMatch(/create table (?!if not exists)/);
    for (const found of sql.matchAll(/create policy (\w+) on public\.(\w+)/g)) {
      expect(sql, found[1]).toContain(`drop policy if exists ${found[1]} on public.${found[2]}`);
    }
    for (const found of sql.matchAll(/create trigger (\w+) /g)) expect(sql, found[1]).toContain(`drop trigger if exists ${found[1]} on`);
  });
});
