// The homepage a visitor sees before they log in. It says what the product
// does today (every area of it), sends the visitor to sign up or log in, and
// promises only what is true: the free plan in its real numbers, no trial.
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({ user: null as null | { userId: string }, loading: false }));
const navigate = vi.hoisted(() => vi.fn());

vi.mock('@/context/AuthContext', () => ({ useAuth: () => auth }));
// The theme of the app: the header's switch reads it and changes it.
const theme = vi.hoisted(() => ({ resolvedMode: 'light' as 'light' | 'dark', setMode: vi.fn() }));
vi.mock('@/context/ThemeContext', () => ({ useTheme: () => theme, useOptionalTheme: () => theme }));
vi.mock('react-router-dom', async (original) => ({
  ...(await original<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

import LandingPage from '@/pages/landing/LandingPage';
import { DEFAULT_PRICING, EUR_PRICING, FREE_PLAN_SUMMARY, USA_PRICING, topupPacksIn } from '@/types/subscription';

const show = () => render(<MemoryRouter><LandingPage /></MemoryRouter>);
const page = () => document.body.textContent ?? '';

/** Where the visitor's browser says they are: the prices start in that country's currency. */
const visitorFrom = (locale: string) => Object.defineProperty(navigator, 'languages', { value: [locale], configurable: true });

beforeEach(() => {
  window.localStorage.clear();
  visitorFrom('en-GB');
  theme.resolvedMode = 'light';
  theme.setMode.mockClear();
  auth.user = null;
  auth.loading = false;
  navigate.mockClear();
});
afterEach(cleanup);

describe('the homepage', () => {
  it('has one main heading and sends a visitor to sign up or to log in', () => {
    show();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    // What the product is, in plain words: everything in one app.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Run your whole business in one app.');
    expect(page()).not.toContain('Win the client');
    const signUp = screen.getAllByRole('link', { name: /start free/i });
    expect(signUp.length).toBeGreaterThan(1);
    for (const link of signUp) expect(link.getAttribute('href')).toBe('/signup');
    const logIn = screen.getAllByRole('link', { name: 'Log in' });
    expect(logIn.length).toBeGreaterThan(0);
    for (const link of logIn) expect(link.getAttribute('href')).toBe('/login');
  });

  it('every link of the top menu goes to a part of the page that is there', () => {
    show();
    const menu = screen.getByRole('navigation', { name: 'Main' });
    const parts = within(menu).getAllByRole('link')
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => href.startsWith('/#'));
    expect(parts).toEqual(expect.arrayContaining(['/#product', '/#how', '/#pricing', '/#faq', '/#contact']));
    for (const href of parts) {
      expect(document.getElementById(href.slice(2)), href).not.toBeNull();
    }
  });

  it('names every area of the product', () => {
    show();
    const product = document.getElementById('product') as HTMLElement;
    for (const area of [
      'Project management', 'CRM and sales', 'Agreements and invoices', 'Email marketing',
      'Calls and meetings', 'Social media', 'HR and payroll', 'AI assistant',
    ]) {
      expect(within(product).getByRole('heading', { level: 3, name: area })).toBeTruthy();
    }
  });

  it('tells the week of one client, from the lead on Monday to the paid invoice on Friday', () => {
    show();
    const how = document.getElementById('how') as HTMLElement;
    const steps = within(how).getAllByRole('listitem');
    expect(steps).toHaveLength(5);
    expect(steps[0].textContent).toMatch(/^Mon/);
    expect(steps[0].textContent).toMatch(/lead/i);
    expect(steps[4].textContent).toMatch(/^Fri/);
    expect(steps[4].textContent).toMatch(/paid/i);
    // It is an example, and the page says so.
    expect(how.textContent).toMatch(/names are made up/i);
  });

  it('says what each area is used in place of', () => {
    show();
    const product = document.getElementById('product') as HTMLElement;
    const rows = within(product).getAllByRole('listitem');
    expect(rows).toHaveLength(8);
    for (const row of rows) expect(row.textContent).toMatch(/In place of/);
  });

  it('says the free plan in its real numbers, with the prices of the one price list', () => {
    show();
    expect(page()).toContain(FREE_PLAN_SUMMARY);
    const { tiers, currencySymbol } = DEFAULT_PRICING;
    const pricing = document.getElementById('pricing') as HTMLElement;
    for (const tier of ['basic', 'advanced', 'premium'] as const) {
      expect(pricing.textContent).toContain(`${currencySymbol}${tiers[tier].monthly}`);
    }
  });

  it('shows the prices in the currency of the visitor, and in another one when they choose it', () => {
    visitorFrom('en-US');
    show();
    const pricing = document.getElementById('pricing') as HTMLElement;
    expect(pricing.textContent).toContain(`$${USA_PRICING.tiers.basic.monthly}`);
    const choice = within(pricing).getByRole('radiogroup', { name: 'Currency' });
    expect(within(choice).getByRole('radio', { name: /USD/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(choice).getByRole('radio', { name: /EUR/ }));
    expect(pricing.textContent).toContain(`€${EUR_PRICING.tiers.basic.monthly}`);
    expect(pricing.textContent).not.toContain(`$${USA_PRICING.tiers.basic.monthly}`);
    // The choice goes with them to the sign-up form.
    expect(window.localStorage.getItem('pm_preferred_currency')).toBe('EUR');
  });

  it('says what credits are for, and what more of them cost in the chosen currency', () => {
    show();
    const pricing = document.getElementById('pricing') as HTMLElement;
    const [small] = topupPacksIn('gbp');
    expect(pricing.textContent).toContain('1,000 credits');
    expect(pricing.textContent).toContain(`£${small.price}`);
    expect(pricing.textContent).toContain('Bought credits do not run out');
    expect(pricing.textContent).toContain('choose your own amount');
  });

  it('says once what every plan includes, and on each plan only what differs', () => {
    show();
    const pricing = document.getElementById('pricing') as HTMLElement;
    expect(within(pricing).getAllByText(/Email marketing/)).toHaveLength(1);
    // What is on every plan is a list of its own, one line for each area.
    const every = within(pricing).getByRole('list', { name: 'On every plan' });
    expect(within(every).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Project management', 'CRM and sales', 'Calls', 'Email marketing', 'Social media', 'HR and payroll', 'AI assistant',
    ]);
  });

  it('each plan shows its people, credits and projects in the same three rows, from the one price list', () => {
    show();
    const pricing = document.getElementById('pricing') as HTMLElement;
    const { tiers } = DEFAULT_PRICING;
    const cards = within(pricing).getAllByRole('article');
    expect(cards.map((c) => within(c).getByRole('heading', { level: 3 }).textContent)).toEqual(['Starter', 'Basic', 'Advanced', 'Premium']);
    (['starter', 'basic', 'advanced', 'premium'] as const).forEach((tier, i) => {
      const terms = [...cards[i].querySelectorAll('dt')].map((d) => d.textContent);
      const values = [...cards[i].querySelectorAll('dd')].map((d) => d.textContent);
      expect(terms, tier).toEqual(['People', 'Credits a month', 'Projects']);
      expect(values, tier).toEqual([
        String(tiers[tier].maxUsers),
        tiers[tier].credits.toLocaleString('en-GB'),
        tiers[tier].limits.projects === null ? 'Unlimited' : String(tiers[tier].limits.projects),
      ]);
    });
    // What only some plans have stays on those plans, in the words of the price list.
    expect(cards[0].textContent).not.toMatch(/phone number|Priority support/);
    expect(cards[2].textContent).toContain('1 phone number included');
    expect(cards[3].textContent).toContain('3 phone numbers included');
    expect(cards[3].textContent).toContain('Priority support');
    // Every plan sends the visitor to sign up, and one plan is pointed out.
    for (const card of cards) expect(within(card).getByRole('link').getAttribute('href')).toBe('/signup');
    expect(cards.filter((c) => /Good for most teams/.test(c.textContent ?? ''))).toHaveLength(1);
    expect(cards[2].textContent).toContain('Good for most teams');
  });

  it('the pricing part wears the colours of the homepage, and comes in when it is scrolled to', () => {
    show();
    const pricing = document.getElementById('pricing') as HTMLElement;
    const cards = within(pricing).getAllByRole('article');
    // One colour for each plan, the brand's own for the one pointed out.
    expect(cards.map((c) => c.getAttribute('data-hue'))).toEqual(['green', 'teal', 'brand', 'violet']);
    // Where the browser cannot watch scrolling (as here), nothing stays hidden.
    for (const card of cards) expect(card.getAttribute('data-visible')).toBe('true');
    const source = readFileSync(resolve(process.cwd(), 'src/components/landing/PricingSection.tsx'), 'utf8');
    expect(source).toContain('useInViewOnce');
    expect(source).toContain('motion-reduce:transform-none');
    expect(source).not.toMatch(/transition-all/);
  });

  it('shows the yearly prices when yearly is switched on', () => {
    show();
    const pricing = document.getElementById('pricing') as HTMLElement;
    const yearly = within(pricing).getByRole('switch', { name: 'Pay yearly' });
    expect(yearly.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(yearly);
    expect(yearly.getAttribute('aria-checked')).toBe('true');
    const { tiers, currencySymbol } = DEFAULT_PRICING;
    expect(pricing.textContent).toContain(`${currencySymbol}${tiers.basic.yearly}`);
    expect(pricing.textContent).toContain('a year');
  });

  it('says "2 months free" for yearly only because a year costs ten months, on every plan', () => {
    show();
    const pricing = document.getElementById('pricing') as HTMLElement;
    expect(pricing.textContent).toContain('Yearly (2 months free)');
    expect(pricing.textContent).not.toContain('about 2 months');
    for (const tier of Object.values(DEFAULT_PRICING.tiers) as Array<{ monthly: number; yearly: number }>) {
      if (tier.monthly > 0) expect(tier.yearly).toBe(tier.monthly * 10);
    }
  });

  it('promises nothing that is not true', () => {
    show();
    expect(page()).not.toMatch(/trial/i);
    expect(page()).not.toMatch(/thousands of teams|trusted by|testimonial/i);
  });

  it('sends somebody who is logged in to their dashboard', () => {
    auth.user = { userId: 'u-sam' };
    show();
    expect(navigate).toHaveBeenCalledWith('/dashboard', { replace: true });
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });
});

describe('the header of the homepage', () => {
  it('has a switch between light and night', () => {
    show();
    const menu = screen.getByRole('navigation', { name: 'Main' });
    fireEvent.click(within(menu).getByRole('button', { name: 'Switch to night mode' }));
    expect(theme.setMode).toHaveBeenCalledWith('dark');
  });

  it('offers light again while it is night', () => {
    theme.resolvedMode = 'dark';
    show();
    const menu = screen.getByRole('navigation', { name: 'Main' });
    expect(within(menu).queryByRole('button', { name: 'Switch to night mode' })).toBeNull();
    fireEvent.click(within(menu).getByRole('button', { name: 'Switch to light mode' }));
    expect(theme.setMode).toHaveBeenCalledWith('light');
  });
});

describe('the product tour on the homepage', () => {
  it('opens on projects and shows the screen of the tab that was pressed', () => {
    show();
    const tabs = screen.getByRole('tablist', { name: 'Product tour' });
    const projects = within(tabs).getByRole('tab', { name: 'Projects' });
    expect(projects.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').textContent).toContain('In progress');

    const crm = within(tabs).getByRole('tab', { name: 'CRM' });
    fireEvent.click(crm);
    expect(crm.getAttribute('aria-selected')).toBe('true');
    expect(projects.getAttribute('aria-selected')).toBe('false');
    const panel = screen.getByRole('tabpanel');
    expect(panel.textContent).toContain('Won');
    expect(panel.textContent).not.toContain('In progress');
    expect(panel.getAttribute('aria-labelledby')).toBe(crm.id);
  });

  it('has a screen for each tab', () => {
    show();
    const tabs = within(screen.getByRole('tablist', { name: 'Product tour' })).getAllByRole('tab');
    // One tile for each of the eight areas.
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Projects', 'CRM', 'Agreements', 'Email', 'Calls', 'Social', 'HR', 'AI']);
    for (const tab of tabs) {
      fireEvent.click(tab);
      expect(screen.getByRole('tabpanel').textContent?.trim().length).toBeGreaterThan(20);
    }
  });

  it('moves with the arrow keys', () => {
    show();
    const tabs = within(screen.getByRole('tablist', { name: 'Product tour' })).getAllByRole('tab');
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs[1], { key: 'ArrowLeft' });
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
    expect(tabs[tabs.length - 1].getAttribute('aria-selected')).toBe('true');
  });
});

describe('the example of the pages of one person on the homepage', () => {
  it('can be tried: switching a page on or off changes the count', () => {
    show();
    const example = screen.getByRole('group', { name: 'Example: the pages of one person' });
    expect(example.textContent).toContain('3 of 6 on');
    const calls = within(example).getByRole('switch', { name: 'Calls' });
    expect(calls.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(calls);
    expect(calls.getAttribute('aria-checked')).toBe('true');
    expect(example.textContent).toContain('4 of 6 on');
    fireEvent.click(within(example).getByRole('switch', { name: 'CRM' }));
    expect(example.textContent).toContain('3 of 6 on');
  });
});

describe('the questions on the homepage', () => {
  it('opens the answer of a question that was pressed, and closes it again', () => {
    show();
    const faq = document.getElementById('faq') as HTMLElement;
    const question = within(faq).getByRole('button', { name: 'Is there a free plan?' });
    expect(question.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(question);
    expect(question.getAttribute('aria-expanded')).toBe('true');
    const answer = document.getElementById(question.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(answer.hidden).toBe(false);
    expect(answer.textContent).toContain(FREE_PLAN_SUMMARY);
    fireEvent.click(question);
    expect(question.getAttribute('aria-expanded')).toBe('false');
    expect(answer.hidden).toBe(true);
  });
});

describe('the look of the homepage', () => {
  // A friendly, colourful page that uses the whole width of the screen. Its
  // colours are the theme's and the homepage's own set (--lp-* in index.css),
  // never a colour written into one place, so light and dark both work.
  const files = [
    'Navbar', 'HeroSection', 'ProductTour', 'FlowSection', 'FeaturesSection',
    'ControlSection', 'PricingSection', 'FaqSection', 'CTASection', 'Footer',
  ];
  const read = (name: string) => readFileSync(resolve(process.cwd(), `src/components/landing/${name}.tsx`), 'utf8');

  it('uses the theme colours and the homepage colours, never a colour of its own', () => {
    const own = /\b(?:bg|text|border|from|via|to|ring|shadow|fill|stroke)-(?:orange|emerald|rose|amber|violet|sky|purple|pink|teal|indigo|fuchsia|yellow|blue|red|green|gray|slate|zinc)-\d{2,3}\b/;
    for (const name of files) expect(read(name), name).not.toMatch(own);
    expect(readFileSync(resolve(process.cwd(), 'src/components/landing/palette.ts'), 'utf8')).not.toMatch(own);
  });

  it('uses the whole width of the screen: no narrow column with side lines', () => {
    for (const name of files) expect(read(name), name).not.toMatch(/max-w-6xl|xl:border-x/);
  });

  it('opens on a first part that fills the screen', () => {
    show();
    const first = screen.getByRole('heading', { level: 1 }).closest('section') as HTMLElement;
    expect(first.className).toContain('min-h-[calc(100svh-4.5rem)]');
  });

  it('gives each area its own colour, on its tile and on its card', () => {
    show();
    const tiles = within(screen.getByRole('tablist', { name: 'Product tour' })).getAllByRole('tab');
    const colours = tiles.map((tile) => tile.getAttribute('data-hue'));
    expect(new Set(colours).size).toBe(8);
    const cards = within(document.getElementById('product') as HTMLElement).getAllByRole('listitem');
    expect(cards.map((card) => card.getAttribute('data-hue'))).toEqual(
      ['Projects', 'CRM', 'Agreements', 'Email', 'Calls', 'Social', 'HR', 'AI'].map((label) => colours[tiles.findIndex((t) => t.textContent === label)]),
    );
  });
});

describe('the message form on the homepage', () => {
  const form = () => within(document.getElementById('contact') as HTMLElement);
  const fill = () => {
    fireEvent.change(form().getByLabelText('Your name'), { target: { value: 'Elena Rossi' } });
    fireEvent.change(form().getByLabelText('Email'), { target: { value: 'elena@northwind.example' } });
    fireEvent.change(form().getByLabelText('Company (optional)'), { target: { value: 'Northwind Studio' } });
    fireEvent.change(form().getByLabelText('Message'), { target: { value: 'Do you have a plan for 12 people?' } });
  };
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('asks for a name, an email and a message, with a field only robots fill', () => {
    show();
    expect(form().getByRole('heading', { name: 'Send us a message' })).toBeTruthy();
    expect((form().getByLabelText('Your name') as HTMLInputElement).required).toBe(true);
    expect((form().getByLabelText('Email') as HTMLInputElement).type).toBe('email');
    expect((form().getByLabelText('Message') as HTMLTextAreaElement).required).toBe(true);
    const trap = document.querySelector('#contact input[name="website"]') as HTMLInputElement;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('sends the message to our own lead form, and says thank you', async () => {
    vi.stubEnv('VITE_CONTACT_FORM_ID', '7c9e6679-7425-40de-944b-e07fc1f90ae7');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, thankYou: 'Thanks, we will reply soon.' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    show();
    fill();
    fireEvent.click(form().getByRole('button', { name: 'Send message' }));
    expect(await form().findByText('Thanks, we will reply soon.')).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/lead-form?id=7c9e6679-7425-40de-944b-e07fc1f90ae7');
    expect(JSON.parse(String(init.body))).toEqual({
      name: 'Elena Rossi', email: 'elena@northwind.example', company: 'Northwind Studio', message: 'Do you have a plan for 12 people?', website: '',
    });
  });

  it('says what went wrong in plain words, and keeps what was typed', async () => {
    vi.stubEnv('VITE_CONTACT_FORM_ID', '7c9e6679-7425-40de-944b-e07fc1f90ae7');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Please enter a valid email address.' }), { status: 400 })));
    show();
    fill();
    fireEvent.click(form().getByRole('button', { name: 'Send message' }));
    expect((await form().findByRole('alert')).textContent).toBe('Please enter a valid email address.');
    expect((form().getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Do you have a plan for 12 people?');
  });

  it('with no lead form to send to, opens an email to us with the message in it', async () => {
    vi.stubEnv('VITE_CONTACT_FORM_ID', '');
    const open = vi.fn();
    vi.stubGlobal('open', open);
    show();
    fill();
    fireEvent.click(form().getByRole('button', { name: 'Send message' }));
    expect(await form().findByText(/Your email app opened with your message/)).toBeTruthy();
    const url = String(open.mock.calls[0][0]);
    expect(url.startsWith('mailto:info@securovix.com?')).toBe(true);
    const body = decodeURIComponent(url.split('body=')[1]);
    expect(body).toContain('Do you have a plan for 12 people?');
    expect(body).toContain('Elena Rossi');
    expect(body).toContain('Northwind Studio');
  });
});

describe('the last part of the homepage', () => {
  const box = () => document.querySelector('#cta [data-visible]') as HTMLElement;

  it('is there at once where the browser cannot watch the scrolling', () => {
    show();
    expect(box().getAttribute('data-visible')).toBe('true');
    expect(box().textContent).toContain('Start on the free plan.');
  });

  it('pops up from the screen, and does it again every time the visitor scrolls back to it', () => {
    // Each part of the page that comes in has a watcher of its own, on its own element.
    type Entries = Array<{ isIntersecting: boolean }>;
    const watchers: Array<{ tell: (entries: Entries) => void; on: Element | null }> = [];
    const stop = vi.fn();
    class Watcher {
      private me: { tell: (entries: Entries) => void; on: Element | null };
      constructor(fn: (entries: Entries) => void) { this.me = { tell: fn, on: null }; watchers.push(this.me); }
      observe(el: Element) { this.me.on = el; }
      disconnect() { stop(); }
    }
    const scrollTo = (inside: (el: Element) => boolean, isIntersecting: boolean) =>
      act(() => watchers.filter((w) => w.on && inside(w.on)).forEach((w) => w.tell([{ isIntersecting }])));
    vi.stubGlobal('IntersectionObserver', Watcher);
    try {
      show();
      const plans = () => [...document.querySelectorAll('#pricing article')].map((a) => a.getAttribute('data-visible'));
      const inCta = (el: Element) => el.closest('#cta') !== null;
      const arePlans = (el: Element) => el.querySelector('article') !== null && el.closest('#pricing') !== null;
      expect(box().getAttribute('data-visible')).toBe('false');
      expect(plans()).toEqual(['false', 'false', 'false', 'false']);
      scrollTo(inCta, false);
      expect(box().getAttribute('data-visible')).toBe('false');
      // The plans come in when the plans are reached; the last part still waits.
      scrollTo(arePlans, true);
      expect(plans()).toEqual(['true', 'true', 'true', 'true']);
      expect(box().getAttribute('data-visible')).toBe('false');
      scrollTo(inCta, true);
      expect(box().getAttribute('data-visible')).toBe('true');
      // Away and back: it goes again, every time.
      scrollTo(inCta, false);
      expect(box().getAttribute('data-visible')).toBe('false');
      scrollTo(inCta, true);
      expect(box().getAttribute('data-visible')).toBe('true');
      // The plans still come in once and stay.
      scrollTo(arePlans, false);
      expect(plans()).toEqual(['true', 'true', 'true', 'true']);
      expect(box().className).toContain('cta-pop');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
