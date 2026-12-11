// "Why this lead is hot": the words of an interested reply, on the lead's page
// and carried onto the deal a person opens from it.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CrmContact, CrmDealStage } from '@/types/crmHub';

const h = vi.hoisted(() => ({ convertLeadToDeal: vi.fn(), navigate: vi.fn() }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: { organizationId: 'o' } }) }));
vi.mock('@/context/CrmCurrencyContext', () => ({ useCrmCurrency: () => ({ code: 'GBP' }) }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => ({ selected: { workspaceId: 'w' } }) }));
vi.mock('@/services/supabase/crmHub/flow', () => ({ convertLeadToDeal: h.convertLeadToDeal }));
vi.mock('react-router-dom', async (original) => ({ ...(await original<typeof import('react-router-dom')>()), useNavigate: () => h.navigate }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));

import { hotDealNote } from '@/lib/crmHotLead';
import { HotLeadCard } from '@/components/crmHub/HotLeadCard';
import { ConvertLeadDialog } from '@/components/crmHub/ConvertLeadDialog';

const REASON = { quote: 'Can you call me on Thursday about a new website?', at: new Date('2026-12-01T10:00:00Z'), source: 'campaign' as const, replyId: 'e1' };
const LEAD = { id: 'lead-1', firstName: 'Elena', lastName: 'Rossi', email: 'elena@harbour.example', companyId: null, workspaceId: 'w', source: 'Email', leadStatus: 'qualified' } as unknown as CrmContact;
const STAGES = [{ id: 's1', name: 'Qualified', status: 'open', sortOrder: 1, probability: 25 }] as unknown as CrmDealStage[];

beforeEach(() => {
  h.convertLeadToDeal.mockReset();
  h.convertLeadToDeal.mockResolvedValue({ deal: { id: 'deal-1', currency: 'GBP' }, companyId: null });
  h.navigate.mockReset();
});
afterEach(cleanup);

describe('the note a deal gets', () => {
  it('says why the lead is hot, in their own words, with the day of the reply', () => {
    expect(hotDealNote(REASON)).toBe('Why this lead is hot (their reply of 1 Dec 2026): “Can you call me on Thursday about a new website?”');
  });
});

describe('the card on the lead’s page', () => {
  it('shows the words and the day, and offers to open a deal', () => {
    const open = vi.fn();
    render(<HotLeadCard reason={REASON} onOpenDeal={open} />);
    expect(screen.getByRole('heading', { name: 'Why this lead is hot' })).toBeTruthy();
    expect(screen.getByText(/Can you call me on Thursday about a new website\?/)).toBeTruthy();
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'From their reply of 1 Dec 2026.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open a deal' }));
    expect(open).toHaveBeenCalled();
  });

  it('shows a stranger’s words as words, never as HTML, and does not move', () => {
    const view = render(<HotLeadCard reason={{ ...REASON, quote: 'We <b>want</b> this' }} onOpenDeal={() => undefined} />);
    expect(screen.getByText(/We <b>want<\/b> this/)).toBeTruthy();
    expect(view.container.querySelector('b')).toBeNull();
    expect(view.container.querySelector('[class*="ai-"]')).toBeNull();
  });

  it('is not there for a lead with no interested reply', () => {
    const view = render(<HotLeadCard reason={null} onOpenDeal={() => undefined} />);
    expect(view.container.textContent).toBe('');
  });
});

describe('opening a deal from the reply', () => {
  const show = (hot: typeof REASON | null) => render(
    <MemoryRouter>
      <ConvertLeadDialog lead={LEAD} stages={STAGES} companies={[]} open onOpenChange={() => undefined} hotReason={hot} />
    </MemoryRouter>,
  );

  it('shows what goes onto the deal, and puts it there when the person converts', async () => {
    show(REASON);
    expect(screen.getByText(/This goes on the deal as a note/)).toBeTruthy();
    expect(screen.getByText(/Can you call me on Thursday about a new website\?/)).toBeTruthy();
    // Nothing is made until the person presses the button.
    expect(h.convertLeadToDeal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Convert to deal' }));
    await waitFor(() => expect(h.convertLeadToDeal).toHaveBeenCalled());
    expect(h.convertLeadToDeal.mock.calls[0][0]).toMatchObject({ lead: LEAD, notes: hotDealNote(REASON) });
  });

  it('puts no note on a deal opened the usual way', async () => {
    show(null);
    expect(screen.queryByText(/This goes on the deal as a note/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Convert to deal' }));
    await waitFor(() => expect(h.convertLeadToDeal).toHaveBeenCalled());
    expect(h.convertLeadToDeal.mock.calls[0][0].notes ?? null).toBeNull();
  });
});
