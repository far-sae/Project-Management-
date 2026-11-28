// The chat of a call: what was written, by whom, and writing to everybody.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CallChatMessage } from '@/services/livekit/callData';
import { CallChatPanel } from '@/components/calling/CallChatPanel';

const message = (over: Partial<CallChatMessage> & { id: string }): CallChatMessage => ({ fromId: 'elena', fromName: 'Elena Rossi', text: 'Hello', at: Date.UTC(2026, 10, 28, 10, 5), mine: false, ...over });
const onSend = vi.fn();
const onClose = vi.fn();
const show = (messages: CallChatMessage[] = []) => render(<CallChatPanel messages={messages} onSend={onSend} onClose={onClose} />);
const box = () => screen.getByLabelText('Message to everybody in the call') as HTMLTextAreaElement;

afterEach(() => { cleanup(); onSend.mockReset(); onClose.mockReset(); });

describe('the chat of a call', () => {
  it('says that nothing was written yet, and that it is not kept', () => {
    show();
    expect(screen.getByRole('heading', { name: 'Chat' })).toBeTruthy();
    expect(screen.getByText('No messages yet.')).toBeTruthy();
    expect(screen.getByText(/not kept after the call/)).toBeTruthy();
  });

  it('shows the messages in the order they came, each with who wrote it', () => {
    show([message({ id: '1', text: 'Can you hear me?' }), message({ id: '2', fromId: 'me', fromName: 'Sam', text: 'Yes', mine: true })]);
    const items = within(screen.getByRole('log', { name: 'Messages' })).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('Elena Rossi');
    expect(items[0].textContent).toContain('Can you hear me?');
    expect(items[1].textContent).toContain('You');
    expect(items[1].textContent).toContain('Yes');
  });

  it('shows what somebody wrote as words only: nothing in it is run or drawn', () => {
    show([message({ id: '1', text: '<img src=x onerror=alert(1)> <b>bold</b>' })]);
    const log = screen.getByRole('log', { name: 'Messages' });
    expect(log.querySelector('img')).toBeNull();
    expect(log.querySelector('b')).toBeNull();
    expect(log.textContent).toContain('<img src=x onerror=alert(1)> <b>bold</b>');
  });

  it('sends what was written with the button, and empties the box when it went out', async () => {
    onSend.mockResolvedValue(true);
    show();
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box(), { target: { value: 'Hello everybody' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenCalledWith('Hello everybody');
    await waitFor(() => expect(box().value).toBe(''));
  });

  it('sends with Enter, and makes a new line with Shift and Enter', async () => {
    onSend.mockResolvedValue(true);
    show();
    fireEvent.change(box(), { target: { value: 'One' } });
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith('One');
    await waitFor(() => expect(box().value).toBe(''));
  });

  it('keeps what was written when it could not be sent', async () => {
    onSend.mockResolvedValue(false);
    show();
    fireEvent.change(box(), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false));
    expect(box().value).toBe('Hello');
  });

  it('sends nothing that is only spaces', () => {
    show();
    fireEvent.change(box(), { target: { value: '   ' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('closes', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Close the chat' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
