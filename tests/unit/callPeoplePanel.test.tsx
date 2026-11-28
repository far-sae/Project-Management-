// The list of people in a call: who is there, whose microphone and camera are
// on, who is showing their screen, and who is waiting to be let in.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CallPeerSnapshot } from '@/services/livekit/LiveKitCallService';
import { CallPeoplePanel } from '@/components/calling/CallPeoplePanel';

const peer = (p: Partial<CallPeerSnapshot> & { userId: string }): CallPeerSnapshot => ({
  displayName: p.userId, audioStream: null, videoStream: null, screenStream: null, isMicMuted: false, isCameraOff: false,
  isScreenSharing: false, canShareScreen: true, isSpeaking: false, isLocal: false, role: 'member', isWaiting: false, isRecording: false, ...p,
});
const me = peer({ userId: 'me', displayName: 'Sam', isLocal: true, isMicMuted: true });
const elena = peer({ userId: 'elena', displayName: 'Elena Rossi', isScreenSharing: true, isSpeaking: true });
const guest = peer({ userId: 'guest:1', displayName: 'Tom Okafor', role: 'guest', isCameraOff: true });
const waiting = peer({ userId: 'guest:2', displayName: 'Priya Nair', role: 'guest', isWaiting: true });

const onClose = vi.fn();
const onDecide = vi.fn();
const onInvite = vi.fn();
const show = (props: Partial<React.ComponentProps<typeof CallPeoplePanel>> = {}) =>
  render(<CallPeoplePanel people={[elena, me, guest]} waiting={[waiting]} busy={{}} canAdmit onDecide={onDecide} onInvite={onInvite} inviting={false} onClose={onClose} {...props} />);
const row = (name: string) => screen.getByRole('listitem', { name });

afterEach(() => { cleanup(); for (const fn of [onClose, onDecide, onInvite]) fn.mockReset(); });

describe('the people of a call', () => {
  it('lists everybody in the call, yourself first, and says how many', () => {
    show();
    expect(screen.getByRole('heading', { name: 'People' })).toBeTruthy();
    const list = screen.getByRole('list', { name: 'In the call (3)' });
    expect(within(list).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['Sam (you)', 'Elena Rossi', 'Tom Okafor (guest)']);
  });

  it('says whose microphone and camera are off', () => {
    show();
    expect(within(row('Sam (you)')).getByLabelText('Microphone off')).toBeTruthy();
    expect(within(row('Sam (you)')).getByLabelText('Camera on')).toBeTruthy();
    expect(within(row('Elena Rossi')).getByLabelText('Microphone on')).toBeTruthy();
    expect(within(row('Tom Okafor (guest)')).getByLabelText('Camera off')).toBeTruthy();
  });

  it('says who is showing their screen and who is speaking', () => {
    show();
    expect(row('Elena Rossi').textContent).toContain('Showing their screen');
    expect(row('Elena Rossi').textContent).toContain('Speaking');
    expect(row('Sam (you)').textContent).not.toContain('Speaking');
  });

  it('marks who has a hand raised', () => {
    show({ hands: ['elena'] });
    expect(within(row('Elena Rossi')).getByLabelText('Hand raised')).toBeTruthy();
    expect(within(row('Sam (you)')).queryByLabelText('Hand raised')).toBeNull();
  });

  it('lets a guest who is waiting in, or not', () => {
    show();
    const list = screen.getByRole('list', { name: 'Waiting to join (1)' });
    expect(within(list).getByRole('listitem', { name: 'Priya Nair (guest)' })).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: 'Admit Priya Nair' }));
    expect(onDecide).toHaveBeenCalledWith('guest:2', 'admit');
    fireEvent.click(within(list).getByRole('button', { name: 'Deny Priya Nair' }));
    expect(onDecide).toHaveBeenCalledWith('guest:2', 'deny');
  });

  it('does not ask twice while a guest is being let in', () => {
    show({ busy: { 'guest:2': true } });
    expect((screen.getByRole('button', { name: 'Admit Priya Nair' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Deny Priya Nair' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows nobody waiting, and no way to let somebody in, to a person who may not', () => {
    show({ canAdmit: false, onInvite: undefined });
    expect(screen.queryByRole('list', { name: /Waiting to join/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Admit/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy a link/ })).toBeNull();
  });

  it('has no waiting part when nobody waits', () => {
    show({ waiting: [] });
    expect(screen.queryByRole('list', { name: /Waiting to join/ })).toBeNull();
  });

  it('copies a link for somebody outside the organisation', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Copy a link to invite a guest' }));
    expect(onInvite).toHaveBeenCalledTimes(1);
    cleanup();
    show({ inviting: true });
    expect((screen.getByRole('button', { name: 'Copy a link to invite a guest' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('copies the link for the team where the call has one', () => {
    const onCopyTeamLink = vi.fn();
    show({ onCopyTeamLink });
    fireEvent.click(screen.getByRole('button', { name: 'Copy a link for the team' }));
    expect(onCopyTeamLink).toHaveBeenCalledTimes(1);
    cleanup();
    show();
    expect(screen.queryByRole('button', { name: 'Copy a link for the team' })).toBeNull();
  });

  it('closes', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Close the list of people' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
