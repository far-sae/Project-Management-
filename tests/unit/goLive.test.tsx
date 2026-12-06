// Going live as a paid product: a customer is never shown how the site is set
// up, and is never asked for a key of their own. Those are the site's to add,
// once, on the server.
import React from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { setInternalsVisible } from '@/lib/publicError';
import { canSeeInternals } from '@/lib/platform';
import { SetupHint } from '@/components/common/SetupHint';

const read = (path: string) => readFileSync(path, 'utf8');
const ME = '0c000000-0000-4000-8000-000000000001';
const CUSTOMER = '0c000000-0000-4000-8000-0000000000ff';

beforeEach(() => setInternalsVisible(false));
afterEach(() => { cleanup(); setInternalsVisible(false); });

describe('who is shown how the site is set up', () => {
  it('is nobody while nobody is named: the owner of a team is a customer, not the site', () => {
    expect(canSeeInternals([], CUSTOMER, { isOwner: true })).toBe(false);
    expect(canSeeInternals([], CUSTOMER, { isOwner: false })).toBe(false);
    expect(canSeeInternals([ME], ME, { isOwner: false })).toBe(true);
    expect(canSeeInternals([ME], CUSTOMER, { isOwner: true })).toBe(false);
  });
});

describe('a set-up hint', () => {
  it('gives a customer the plain sentence, and nothing about set-up', () => {
    render(<p><SetupHint other="Meetings are not switched on yet.">Run the database file, then reload.</SetupHint></p>);
    expect(screen.getByText('Meetings are not switched on yet.')).toBeTruthy();
    expect(screen.queryByText(/database file/)).toBeNull();
    expect(screen.queryByText('Only you see this')).toBeNull();
  });

  it('tells the person who runs the site that only they see it', () => {
    setInternalsVisible(true);
    render(<p><SetupHint other="Meetings are not switched on yet.">Run the database file, then reload.</SetupHint></p>);
    expect(screen.getByText(/Run the database file, then reload\./)).toBeTruthy();
    expect(screen.getByText('Only you see this')).toBeTruthy();
    expect(screen.queryByText('Meetings are not switched on yet.')).toBeNull();
  });

  it('can leave the mark out where the hint is a block of its own that says so already', () => {
    setInternalsVisible(true);
    render(<SetupHint other={null} mark={false}><p>Set the redirect address.</p></SetupHint>);
    expect(screen.getByText('Set the redirect address.')).toBeTruthy();
    expect(screen.queryByText('Only you see this')).toBeNull();
  });
});

describe('where the set-up check is', () => {
  it('is not in the CRM settings: those are the same for the site and for a customer', () => {
    const src = read('src/pages/crmHub/Settings.tsx');
    expect(src).not.toContain('SetupCheck');
    expect(src).not.toMatch(/Set-up check/);
    expect(src).not.toContain('useInternalsVisible');
  });

  it('is on the page of the people who run the site, for them only', () => {
    const src = read('src/pages/admin/AdminDashboard.tsx');
    expect(src).toContain("import { NobodyRunsTheSite, SetupCheck } from '@/components/crmHub/SetupCheck'");
    expect(src).toMatch(/\{showSetup && <TabsTrigger value="setup"/);
    expect(src).toMatch(/\{showSetup && <TabsContent value="setup"><SetupCheck \/><\/TabsContent>\}/);
    expect(src).toContain('const showSetup = useInternalsVisible();');
  });
});

describe('when nobody is named as the one who runs the site', () => {
  it('says so on their own page, with the setting to add: otherwise set-up is hidden from everybody and nobody knows why', async () => {
    const { NobodyRunsTheSite } = await import('@/components/crmHub/SetupCheck');
    render(<NobodyRunsTheSite owners={[]} />);
    const note = screen.getByRole('note');
    expect(note.textContent).toContain('Nobody is named as the person who runs the site');
    expect(note.textContent).toContain('VITE_APP_OWNER_USER_IDS');
    cleanup();
    const named = render(<NobodyRunsTheSite owners={[ME]} />);
    expect(named.container.textContent).toBe('');
    expect(read('src/pages/admin/AdminDashboard.tsx')).toContain('<NobodyRunsTheSite owners={APP_OWNERS} />');
  });
});

describe('the switch that makes teams pay', () => {
  it('says what else it opens: Find leads for every team', () => {
    const sql = read('supabase/deploy/credits_switch_on.sql');
    expect(sql).toMatch(/every team can use Find leads/i);
    expect(sql).toContain('LEADS_ALLOWED_ORGS');
  });

  it('says it opens calling to every team too, with the daily limits', () => {
    const sql = read('supabase/deploy/credits_switch_on.sql');
    expect(sql).toMatch(/every team can call/i);
    expect(sql).toContain('TWILIO_ALLOWED_ORGS');
    expect(sql).toMatch(/100 calls and 300 minutes/);
    expect(sql).not.toMatch(/Calling is not changed/);
  });
});
