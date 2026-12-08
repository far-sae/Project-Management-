// The clock is on every signed-in page, and only once on any screen.
//
// From a tablet up (md) it is the pill in the page's top row: AppHeader, a
// PageHeader with `clock`, the CRM's top row (once for every CRM page), or a
// page's own top row. On a phone the pill is hidden and the icon is in the
// fixed phone bar on top of every page (Sidebar); the phone bar is hidden from
// md up. A viewer has no clock anywhere.
//
// Part 1 walks every signed-in route of src/App.tsx and checks where its clock
// comes from: exactly one top row of the page draws it. Part 2 renders each
// kind of top row and the phone bar for a member and for a viewer.
import React from 'react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

// ── Part 1: every signed-in route ────────────────────────────────────────────

const ROOT = process.cwd();
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');

/** Where a file draws the clock: AppHeader (which has it), HeaderClock itself, or a PageHeader asked for it. */
function clockSources(source: string): { appHeader: number; own: number } {
  const appHeader = (source.match(/<AppHeader\b/g) ?? []).length;
  const headerClock = (source.match(/<HeaderClock\b/g) ?? []).length;
  // A PageHeader with `clock` among its props: on its one line, or up to the line that closes it ("/>").
  let pageHeaderClock = 0;
  for (const m of source.matchAll(/<PageHeader\b/g)) {
    const rest = source.slice(m.index);
    const eol = rest.indexOf('\n');
    const firstLine = eol === -1 ? rest : rest.slice(0, eol);
    const block = firstLine.includes('/>') ? firstLine : rest.slice(0, rest.search(/\n\s*\/>/) + 1);
    // The prop alone: `clock` at the end of a line or just before "/>" (not the word in a sentence).
    if (/\sclock\s*(\/>|$)/m.test(block)) pageHeaderClock += 1;
  }
  return { appHeader, own: headerClock + pageHeaderClock };
}
const hasClock = (file: string) => {
  const { appHeader, own } = clockSources(read(file));
  return appHeader + own > 0;
};

type RouteEntry = { path: string; component: string | null };

/** The routes of the signed-in app (inside AppLayout, and /admin), with the component each one opens (null: a redirect). */
function signedInRoutes(): RouteEntry[] {
  const app = read('src/App.tsx');
  const start = app.indexOf('element: <AppLayout />');
  const end = app.indexOf("path: '*'", start);
  const body = app.slice(start, end);
  const marks = [...body.matchAll(/path:\s*'([^']+)'/g)];
  const routes: RouteEntry[] = [];
  let inCrm = false;
  marks.forEach((m, i) => {
    const segment = body.slice(m.index, i + 1 < marks.length ? marks[i + 1].index : body.length);
    const raw = m[1];
    if (raw === '/crm') inCrm = true;
    else if (raw.startsWith('/')) inCrm = false;
    const path = raw.startsWith('/') ? raw : `/crm/${raw}`;
    const component = /<Navigate\b/.test(segment.split('element')[1] ?? '') ? null : (/lazy(?:App)?Route\(<(\w+)/.exec(segment)?.[1] ?? null);
    routes.push({ path: inCrm && raw === '/crm' ? '/crm' : path, component });
  });
  return routes;
}

/** The file of each page component, from the lazy imports of App.tsx. */
function componentFiles(): Record<string, string> {
  const app = read('src/App.tsx');
  const out: Record<string, string> = {};
  for (const m of app.matchAll(/const (\w+) = React\.lazy\(\(\) => import\('@\/([^']+)'\)/g)) {
    const base = `src/${m[2]}`;
    out[m[1]] = [`${base}.tsx`, `${base}/index.tsx`].find((f) => { try { return statSync(join(ROOT, f)).isFile(); } catch { return false; } }) ?? `${base}.tsx`;
  }
  // Made in App.tsx itself: the project page under a key.
  out.KeyedProjectView = 'src/pages/kanban/ProjectView.tsx';
  return out;
}

/** A page that only chooses between other pages: the pages it opens draw the top row. */
const OPENS: Record<string, string[]> = {
  HrEntryPage: ['src/pages/HR.tsx', 'src/pages/MyHR.tsx'],
  // Only sends the person on to /hr.
  MyHrRedirectPage: [],
};

describe('every signed-in page has the clock, from exactly one top row', () => {
  const routes = signedInRoutes();
  const files = componentFiles();

  it('finds the routes of the app', () => {
    const paths = routes.map((r) => r.path);
    for (const p of ['/dashboard', '/project/:projectId', '/tasks', '/crm', '/crm/contacts', '/crm/deals/:id', '/find-leads', '/calls', '/email', '/social', '/contracts', '/call-check', '/settings', '/admin', '/hr']) {
      expect(paths).toContain(p);
    }
    expect(routes.length).toBeGreaterThan(50);
  });

  it('a page outside the CRM draws the clock itself (or through AppHeader)', () => {
    const missing: string[] = [];
    for (const { path, component } of routes) {
      if (!component || path.startsWith('/crm/') || component === 'CrmLayout') continue;
      const drawn = OPENS[component] ?? [files[component]];
      for (const file of drawn) if (!file || !hasClock(file)) missing.push(`${path} (${file ?? component})`);
    }
    expect(missing).toEqual([]);
  });

  it('every CRM page gets it once, from the CRM top row, and none draws its own', () => {
    expect(hasClock('src/pages/crmHub/CrmLayout.tsx')).toBe(true);
    const twice: string[] = [];
    for (const { path, component } of routes) {
      if (!component || !path.startsWith('/crm/')) continue;
      const file = files[component];
      if (file && hasClock(file)) twice.push(`${path} (${file})`);
    }
    expect(twice).toEqual([]);
  });

  it('no page draws it twice: never AppHeader and a clock of its own in one file', () => {
    const pages: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(join(ROOT, dir))) {
        const rel = `${dir}/${name}`;
        if (statSync(join(ROOT, rel)).isDirectory()) walk(rel);
        else if (rel.endsWith('.tsx')) pages.push(rel);
      }
    };
    walk('src/pages');
    const both = pages.filter((f) => {
      const { appHeader, own } = clockSources(read(f));
      return appHeader > 0 && own > 0;
    });
    expect(both).toEqual([]);
  });
});

// ── Part 2: each kind of top row, for a member and for a viewer ──────────────

const h = vi.hoisted(() => ({
  org: { isAdmin: false, isViewer: false, isOwner: false, areaLevel: () => 'none', canAccessPage: () => true, partOpen: () => true } as Record<string, unknown>,
  time: { openEntry: null, loading: false, clockIn: vi.fn(), clockOut: vi.fn() },
}));

vi.mock('@/hooks/useOwnClock', () => ({ useOwnClock: () => h.time }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'sam', displayName: 'Sam', email: 'sam@example.com' }, signOut: () => undefined }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ trialInfo: null, hasFeature: () => true }) }));
vi.mock('@/context/CrmCurrencyContext', () => ({ CrmCurrencyProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: [] }) }));
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const ws = { workspaceId: 'ws-1', name: 'Northwind' };
  const value = { selected: ws, selectedId: 'ws-1', isAll: false, isUnassigned: false, menuPages: null, select: () => undefined, DEFAULT_WORKSPACE_ID: 'ws-1', workspaces: [ws], loading: false };
  return { useSelectedWorkspace: () => value, ALL_WORKSPACES_ID: 'all' };
});
vi.mock('@/hooks/usePinnedProjects', () => ({ usePinnedProjects: () => ({ pinnedIds: [], isPinned: () => false, toggle: () => undefined }) }));
vi.mock('@/components/sidebar/WorkspaceSwitcher', () => ({ WorkspaceSwitcher: () => null }));
vi.mock('@/components/sidebar/ThemeQuickToggle', () => ({ ThemeQuickToggle: () => null }));
vi.mock('@/components/notifications/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('@/components/brand/TaskCalendarLogo', () => ({ TaskCalendarLogo: () => null }));
vi.mock('@/components/credits/CreditsChip', () => ({ CreditsChip: () => null }));
vi.mock('@/components/credits/PageCredits', () => ({ PageCredits: () => null }));

import { AppHeader } from '@/components/layout/AppHeader';
import { PageHeader } from '@/components/common/PageHeader';
import { Sidebar } from '@/components/sidebar/Sidebar';
import { HeaderClock, ICON_CLASS, PILL_CLASS } from '@/components/time/HeaderClock';
import { CrmLayout } from '@/pages/crmHub/CrmLayout';

const pills = () => document.querySelectorAll('[data-clock="pill"]');
const icons = () => document.querySelectorAll('[data-clock="icon"]');
const KINDS: Array<[string, () => React.ReactElement]> = [
  ['AppHeader', () => <MemoryRouter><AppHeader left={<h1>My Tasks</h1>} /></MemoryRouter>],
  ['PageHeader with clock', () => <PageHeader title="Email" clock />],
  ['the CRM top row', () => (
    <MemoryRouter initialEntries={['/crm/contacts']}>
      <Routes><Route path="/crm" element={<CrmLayout />}><Route path="contacts" element={<p>Leads</p>} /></Route></Routes>
    </MemoryRouter>
  )],
  ['a page of its own', () => <div><HeaderClock /></div>],
];

beforeEach(() => {
  h.org = { isAdmin: false, isViewer: false, isOwner: false, areaLevel: () => 'none', canAccessPage: () => true, partOpen: () => true };
});
afterEach(cleanup);

describe('one clock on any screen', () => {
  it.each(KINDS)('%s: one pill, shown from md up, and no icon', (_name, ui) => {
    render(ui());
    expect(pills()).toHaveLength(1);
    expect(icons()).toHaveLength(0);
    expect((pills()[0] as HTMLElement).className).toBe(PILL_CLASS);
  });

  it('the phone bar: one icon, shown below md only, and no pill', () => {
    render(<MemoryRouter initialEntries={['/tasks']}><Sidebar /></MemoryRouter>);
    expect(icons()).toHaveLength(1);
    expect(pills()).toHaveLength(0);
    expect((icons()[0] as HTMLElement).className).toBe(ICON_CLASS);
    // The bar itself is gone from md up, where the pill is.
    expect((icons()[0].closest('.fixed') as HTMLElement).className).toContain('md:hidden');
    expect(PILL_CLASS).toContain('md:flex');
    expect(PILL_CLASS.split(' ')).toContain('hidden');
  });

  it('a page outside the app frame (no phone bar) has both, never at the same width', () => {
    render(<HeaderClock variant="both" />);
    expect(pills()).toHaveLength(1);
    expect(icons()).toHaveLength(1);
  });

  it.each([...KINDS, ['the phone bar', () => <MemoryRouter initialEntries={['/tasks']}><Sidebar /></MemoryRouter>] as [string, () => React.ReactElement]])(
    '%s: no clock for a viewer', (_name, ui) => {
      h.org = { ...h.org, isViewer: true };
      render(ui());
      expect(pills()).toHaveLength(0);
      expect(icons()).toHaveLength(0);
    },
  );
});
