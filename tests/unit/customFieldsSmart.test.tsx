// Custom fields recognise what is put in them: paste a link and the field
// names itself; on the page the value becomes something that can be pressed.
import React, { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CustomFieldsEditor } from '@/components/crmHub/CustomFieldsEditor';
import { SmartFieldValue } from '@/components/crmHub/SmartFieldValue';
import type { CustomFieldRow } from '@/lib/customFields';

afterEach(cleanup);

const Form: React.FC<{ start?: CustomFieldRow[]; seen?: (rows: CustomFieldRow[]) => void }> = ({ start = [], seen }) => {
  const [rows, setRows] = useState<CustomFieldRow[]>(start);
  return <CustomFieldsEditor rows={rows} onChange={(next) => { setRows(next); seen?.(next); }} />;
};

const nameBox = (n = 1) => screen.getByRole('textbox', { name: `Custom field ${n} name` }) as HTMLInputElement;
const valueBox = (n = 1) => screen.getByRole('textbox', { name: `Custom field ${n} value` }) as HTMLInputElement;

describe('custom fields: what is put in is recognised', () => {
  it('names an unnamed field after the link that was put in it', () => {
    render(<Form />);
    fireEvent.click(screen.getByRole('button', { name: 'Add custom field' }));
    fireEvent.change(valueBox(), { target: { value: 'https://www.linkedin.com/in/elena-rossi' } });
    expect(nameBox().value).toBe('LinkedIn');
    expect(screen.getByText('LinkedIn link')).toBeTruthy();
  });

  it('keeps a name somebody wrote', () => {
    render(<Form />);
    fireEvent.click(screen.getByRole('button', { name: 'Add custom field' }));
    fireEvent.change(nameBox(), { target: { value: 'Profile' } });
    fireEvent.change(valueBox(), { target: { value: 'https://www.linkedin.com/in/elena-rossi' } });
    expect(nameBox().value).toBe('Profile');
    expect(screen.getByText('LinkedIn link')).toBeTruthy();
  });

  it('moves a link that was pasted into the name box to the value, and names the field', () => {
    render(<Form />);
    fireEvent.click(screen.getByRole('button', { name: 'Add custom field' }));
    fireEvent.paste(nameBox(), { clipboardData: { getData: () => ' https://instagram.com/northwind.studio ' } });
    expect(nameBox().value).toBe('Instagram');
    expect(valueBox().value).toBe('https://instagram.com/northwind.studio');
  });

  it('leaves a pasted name alone when it is only words, or when there is a value already', () => {
    render(<Form start={[{ id: 'r1', name: '', value: 'Something' }]} />);
    const ordinary = fireEvent.paste(nameBox(), { clipboardData: { getData: () => 'Budget range' } });
    expect(ordinary).toBe(true); // not stopped: the box takes the words as usual
    const link = fireEvent.paste(nameBox(), { clipboardData: { getData: () => 'https://northwind.co.uk' } });
    expect(link).toBe(true);
    expect(valueBox().value).toBe('Something');
  });

  it('counts on when the lead has that field already', () => {
    render(<Form start={[{ id: 'r1', name: 'LinkedIn', value: 'https://linkedin.com/in/elena-rossi' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add custom field' }));
    fireEvent.change(valueBox(2), { target: { value: 'https://linkedin.com/in/tom-okafor' } });
    expect(nameBox(2).value).toBe('LinkedIn 2');
  });

  it('says nothing about ordinary words', () => {
    render(<Form />);
    fireEvent.click(screen.getByRole('button', { name: 'Add custom field' }));
    fireEvent.change(valueBox(), { target: { value: 'Retail' } });
    expect(nameBox().value).toBe('');
    expect(screen.queryByText(/link$/)).toBeNull();
  });
});

describe('custom fields: the kinds that are one press away', () => {
  it('adds an email field, with a box for an email address', () => {
    render(<Form />);
    fireEvent.click(screen.getByRole('button', { name: 'Add an email field' }));
    expect(nameBox().value).toBe('Other email');
    expect(valueBox().type).toBe('email');
    expect(document.activeElement).toBe(valueBox());
    fireEvent.change(valueBox(), { target: { value: 'elena at northwind' } });
    expect(screen.getByText('This does not look like an email address.')).toBeTruthy();
    fireEvent.change(valueBox(), { target: { value: 'elena@northwind.test' } });
    expect(screen.queryByText('This does not look like an email address.')).toBeNull();
    expect(screen.getByText('Email address')).toBeTruthy();
    // The name was chosen with the button: what is typed in the value does not change it.
    expect(nameBox().value).toBe('Other email');
  });

  it('adds a phone field, with a box for a phone number', () => {
    render(<Form />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a phone field' }));
    expect(nameBox().value).toBe('Other phone');
    expect(valueBox().type).toBe('tel');
    fireEvent.change(valueBox(), { target: { value: '07700 900123' } });
    expect(screen.getByText('Phone number')).toBeTruthy();
    fireEvent.change(valueBox(), { target: { value: 'ask Dana' } });
    expect(screen.getByText('This does not look like a phone number.')).toBeTruthy();
  });

  it('adds a second one under the next name', () => {
    render(<Form />);
    fireEvent.click(screen.getByRole('button', { name: 'Add an email field' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add an email field' }));
    expect(nameBox(1).value).toBe('Other email');
    expect(nameBox(2).value).toBe('Other email 2');
  });

  it('offers a website and the social media pages too', () => {
    render(<Form />);
    for (const name of ['Add a website field', 'Add a LinkedIn field', 'Add an Instagram field', 'Add a Facebook field', 'Add a WhatsApp field']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Add an Instagram field' }));
    expect(nameBox().value).toBe('Instagram');
    fireEvent.change(valueBox(), { target: { value: '@northwind.studio' } });
    expect(screen.getByText('Instagram link')).toBeTruthy();
  });

  it('says nothing while the box is empty', () => {
    render(<Form />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a phone field' }));
    expect(screen.queryByText(/does not look like/)).toBeNull();
  });
});

describe('a custom field on the page', () => {
  it('writes to another email address of the lead from the app, when the page can', () => {
    const asked: string[] = [];
    render(<SmartFieldValue name="Other email" value="elena@northwind.test" onEmail={(to) => asked.push(to)} />);
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Email: elena@northwind.test' }));
    expect(asked).toEqual(['elena@northwind.test']);
  });

  it('rings another number of the lead from the app, when the page can', () => {
    const asked: string[] = [];
    render(<SmartFieldValue name="Other phone" value="020 7946 0958" onPhone={(to) => asked.push(to)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Phone: 020 7946 0958' }));
    expect(asked).toEqual(['020 7946 0958']);
  });

  it('shows a link as something to press, opened in a new tab', () => {
    render(<SmartFieldValue name="LinkedIn" value="https://www.linkedin.com/in/elena-rossi" />);
    const link = screen.getByRole('link', { name: 'LinkedIn: in/elena-rossi' }) as HTMLAnchorElement;
    expect(link.href).toBe('https://www.linkedin.com/in/elena-rossi');
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    expect(link.rel).toContain('noreferrer');
  });

  it('opens an email address and a phone number with the device', () => {
    render(<><SmartFieldValue name="Other email" value="elena@northwind.test" /><SmartFieldValue name="Office phone" value="020 7946 0958" /></>);
    const email = screen.getByRole('link', { name: 'Email: elena@northwind.test' }) as HTMLAnchorElement;
    expect(email.getAttribute('href')).toBe('mailto:elena@northwind.test');
    expect(email.target).toBe('');
    expect(screen.getByRole('link', { name: 'Phone: 020 7946 0958' }).getAttribute('href')).toBe('tel:02079460958');
  });

  it('shows ordinary words as they are', () => {
    render(<SmartFieldValue name="Industry" value="Retail" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Retail')).toBeTruthy();
  });
});
