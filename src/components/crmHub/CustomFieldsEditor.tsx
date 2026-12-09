import React, { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  CUSTOM_FIELD_LIMIT, CUSTOM_FIELD_NAME_MAX, CUSTOM_FIELD_VALUE_MAX,
  customFieldLabel, newCustomFieldRow, type CustomFieldRow,
} from '@/lib/customFields';
import { defFor, fieldKey, type FieldDef } from '@/lib/crmFieldTypes';
import { readSmartValue, smartFieldName, type SmartKind } from '@/lib/smartField';
import { SMART_ICON } from '@/components/crmHub/SmartFieldValue';

/** How many already-used names are offered as one-click buttons. */
const SUGGESTION_LIMIT = 6;

/**
 * The kinds of field that are one press away. Each gives the field its name,
 * a box that suits it (an email box, a phone box) and a word under the box
 * when what was typed is not that kind of thing.
 */
const QUICK: Array<{ kind: SmartKind; chip: string; add: string; name: string; type?: string; inputMode?: 'email' | 'tel' | 'url'; placeholder: string; wrong: string }> = [
  { kind: 'email', chip: 'Email', add: 'Add an email field', name: 'Other email', type: 'email', inputMode: 'email', placeholder: 'name@company.com', wrong: 'This does not look like an email address.' },
  { kind: 'phone', chip: 'Phone', add: 'Add a phone field', name: 'Other phone', type: 'tel', inputMode: 'tel', placeholder: '+44 7700 900123', wrong: 'This does not look like a phone number.' },
  { kind: 'website', chip: 'Website', add: 'Add a website field', name: 'Website', inputMode: 'url', placeholder: 'northwind.co.uk', wrong: 'This does not look like a web address.' },
  { kind: 'linkedin', chip: 'LinkedIn', add: 'Add a LinkedIn field', name: 'LinkedIn', inputMode: 'url', placeholder: 'Paste the link, or type the name', wrong: 'This does not look like a LinkedIn page.' },
  { kind: 'instagram', chip: 'Instagram', add: 'Add an Instagram field', name: 'Instagram', inputMode: 'url', placeholder: 'Paste the link, or type the @name', wrong: 'This does not look like an Instagram page.' },
  { kind: 'facebook', chip: 'Facebook', add: 'Add a Facebook field', name: 'Facebook', inputMode: 'url', placeholder: 'Paste the link, or type the name', wrong: 'This does not look like a Facebook page.' },
  { kind: 'whatsapp', chip: 'WhatsApp', add: 'Add a WhatsApp field', name: 'WhatsApp', type: 'tel', inputMode: 'tel', placeholder: '+44 7700 900123', wrong: 'This does not look like a WhatsApp number.' },
];
const quickOf = (kind: SmartKind | undefined) => QUICK.find((q) => q.kind === kind);
/** A field saved earlier under one of these names ("Other email", "Other email 2") is that kind again when the form opens. */
const quickByName = (name: string) => {
  const key = fieldKey(name).replace(/ \d+$/, '');
  return QUICK.find((q) => fieldKey(q.name) === key);
};

/** The next free name: "Other email", then "Other email 2". */
function freeName(base: string, taken: string[]): string {
  const used = new Set(taken.map(fieldKey));
  if (!used.has(fieldKey(base))) return base;
  for (let n = 2; n < 100; n += 1) {
    if (!used.has(fieldKey(`${base} ${n}`))) return `${base} ${n}`;
  }
  return base;
}

interface CustomFieldsEditorProps {
  rows: CustomFieldRow[];
  onChange: (rows: CustomFieldRow[]) => void;
  /** Stored keys in use on other leads, offered so the same names get reused. */
  suggestions?: string[];
  /** The workspace's typed fields: these get a number box, a date box or a list instead of a text box. */
  defs?: FieldDef[];
  /** A sentence to show when the rows cannot be saved as they are. */
  error?: string | null;
  disabled?: boolean;
}

/**
 * The "Custom fields" part of a lead form: any number of name and value
 * pairs. Names already used on other leads are one click away, so the same
 * field is spelled the same on every lead.
 *
 * What is put in a value is recognised: a link, a social media page, an email
 * address or a phone number gets its sign under the box, and a field nobody
 * named yet is named after it ("LinkedIn", "Website"). A link pasted into the
 * name box by mistake is moved to the value.
 */
export const CustomFieldsEditor: React.FC<CustomFieldsEditorProps> = ({
  rows, onChange, suggestions = [], defs = [], error, disabled,
}) => {
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const [focus, setFocus] = useState<string | null>(null);
  /** Rows this form named by itself. Such a name follows the value until somebody writes a name of their own. */
  const named = useRef(new Set<string>());
  /** Rows added with one of the kind buttons, and the kind each was added as. */
  const kinds = useRef(new Map<string, SmartKind>());

  // A new row takes the cursor: its name, or its value when the name is filled in.
  useEffect(() => {
    if (!focus) return;
    inputs.current.get(focus)?.focus();
    setFocus(null);
  }, [focus]);

  const taken = new Set(rows.map((r) => fieldKey(r.name)));
  // The workspace's own typed fields first, then names used on other leads; each once.
  const offered = [...defs.map((d) => d.name), ...suggestions.map((key) => customFieldLabel(key))]
    .filter((label, i, all) => !taken.has(fieldKey(label)) && all.findIndex((other) => fieldKey(other) === fieldKey(label)) === i)
    .slice(0, SUGGESTION_LIMIT);
  const full = rows.length >= CUSTOM_FIELD_LIMIT;

  const add = (name = '') => {
    const row = newCustomFieldRow(name);
    onChange([...rows, row]);
    setFocus(`${row.id}:${name ? 'value' : 'name'}`);
  };
  const addKind = (kind: SmartKind) => {
    const quick = quickOf(kind);
    if (!quick) return;
    const row = newCustomFieldRow(freeName(quick.name, rows.map((r) => r.name)));
    kinds.current.set(row.id, kind);
    onChange([...rows, row]);
    setFocus(`${row.id}:value`);
  };
  const patch = (id: string, change: Partial<CustomFieldRow>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const namesBut = (id: string) => rows.filter((r) => r.id !== id).map((r) => r.name);

  const setName = (row: CustomFieldRow, name: string) => {
    named.current.delete(row.id);
    patch(row.id, { name });
  };
  const setValue = (row: CustomFieldRow, value: string) => {
    const ours = named.current.has(row.id);
    if (row.name.trim() !== '' && !ours) return patch(row.id, { value });
    const name = smartFieldName(value, namesBut(row.id));
    if (name) named.current.add(row.id);
    else named.current.delete(row.id);
    patch(row.id, { value, name: name ?? (ours ? '' : row.name) });
  };
  /** A link (or an address, or a number) pasted into the name box of an empty row belongs in the value. */
  const pasteIntoName = (row: CustomFieldRow, event: React.ClipboardEvent<HTMLInputElement>) => {
    if (row.value.trim() !== '' || row.name.trim() !== '') return;
    const pasted = event.clipboardData.getData('text').trim();
    const name = smartFieldName(pasted, namesBut(row.id));
    if (!name) return;
    event.preventDefault();
    named.current.add(row.id);
    patch(row.id, { name, value: pasted.slice(0, CUSTOM_FIELD_VALUE_MAX) });
    setFocus(`${row.id}:value`);
  };
  const hold = (key: string) => (el: HTMLInputElement | null) => {
    if (el) inputs.current.set(key, el);
    else inputs.current.delete(key);
  };

  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Custom fields">
      <div>
        <p className="text-sm font-medium text-foreground">Custom fields</p>
        <p className="text-xs text-muted-foreground">
          Anything else worth keeping about this lead, like a budget or an industry.
          Add another email, a phone number, a website or a social media page with one press;
          a link you paste is recognised by itself.
        </p>
      </div>

      {rows.map((row, i) => (
        <div key={row.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
          <Input
            ref={hold(`${row.id}:name`)}
            value={row.name}
            onChange={(e) => setName(row, e.target.value)}
            onPaste={(e) => pasteIntoName(row, e)}
            placeholder="Name"
            aria-label={`Custom field ${i + 1} name`}
            maxLength={CUSTOM_FIELD_NAME_MAX}
            autoComplete="off"
            disabled={disabled}
          />
          {(() => {
            const def = defFor(defs, row.name);
            if (def?.kind === 'choice' && def.options.length > 0) {
              // What is written stays offered even when it is no longer one of the choices, so it is never lost by opening the form.
              const known = def.options.some((o) => o.toLowerCase() === row.value.trim().toLowerCase());
              return (
                <select
                  value={row.value}
                  onChange={(e) => patch(row.id, { value: e.target.value })}
                  aria-label={`Custom field ${i + 1} value`}
                  disabled={disabled}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                >
                  <option value="">Choose…</option>
                  {!known && row.value.trim() !== '' && <option value={row.value}>{row.value}</option>}
                  {def.options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              );
            }
            // A row added as an email, a phone or a page gets the box that suits it.
            const quick = def ? undefined : quickOf(kinds.current.get(row.id)) ?? quickByName(row.name);
            return (
              <Input
                ref={hold(`${row.id}:value`)}
                type={def?.kind === 'date' ? 'date' : quick?.type ?? 'text'}
                inputMode={def?.kind === 'number' ? 'decimal' : quick?.inputMode}
                value={row.value}
                onChange={(e) => (def ? patch(row.id, { value: e.target.value }) : setValue(row, e.target.value))}
                placeholder={def?.kind === 'number' ? 'A number' : quick?.placeholder ?? 'Value, or paste a link'}
                aria-label={`Custom field ${i + 1} value`}
                maxLength={CUSTOM_FIELD_VALUE_MAX}
                autoComplete="off"
                disabled={disabled}
              />
            );
          })()}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            aria-label={`Remove custom field ${row.name.trim() || i + 1}`}
            onClick={() => { kinds.current.delete(row.id); named.current.delete(row.id); onChange(rows.filter((r) => r.id !== row.id)); }}
            disabled={disabled}
          >
            <X aria-hidden />
          </Button>
          {(() => {
            // Under the value: what it was recognised as. Typed fields (number, date, list) say what they are already.
            if (defFor(defs, row.name)) return null;
            const read = readSmartValue(row.value, row.name);
            const quick = quickOf(kinds.current.get(row.id)) ?? quickByName(row.name);
            // Added as an email (or a phone, or a page) and what was typed is something else: said, never stopped.
            const fits = !quick || !read || read.kind === quick.kind
              || (quick.kind === 'whatsapp' && read.kind === 'phone') || (quick.kind === 'phone' && read.kind === 'whatsapp');
            if (quick && row.value.trim() !== '' && (!read || !fits)) {
              return <p className="col-start-2 -mt-1 text-xs text-warning-soft-foreground">{quick.wrong}</p>;
            }
            if (!read) return null;
            const Icon = SMART_ICON[read.kind];
            return (
              <p className="col-start-2 -mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                <Icon className="h-3 w-3 shrink-0" aria-hidden />
                <span>{read.hint}</span>
              </p>
            );
          })()}
        </div>
      ))}

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Add custom field"
          onClick={() => add()}
          disabled={disabled || full}
        >
          <Plus aria-hidden />Add field
        </Button>
        {!full && QUICK.map((quick) => {
          const Icon = SMART_ICON[quick.kind];
          return (
            <button
              key={quick.kind}
              type="button"
              aria-label={quick.add}
              onClick={() => addKind(quick.kind)}
              disabled={disabled}
              className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border px-2.5 text-xs text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <Icon className="h-3 w-3 text-muted-foreground" aria-hidden />{quick.chip}
            </button>
          );
        })}
        {!full && offered.map((label) => (
          <button
            key={label}
            type="button"
            aria-label={`Add field ${label}`}
            onClick={() => add(label)}
            disabled={disabled}
            className="inline-flex min-h-7 items-center gap-1 rounded-full border border-dashed border-border px-2.5 text-xs text-muted-foreground transition-colors hover:border-solid hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            <Plus className="h-3 w-3" aria-hidden />{label}
          </button>
        ))}
      </div>
      {full && (
        <p className="text-xs text-muted-foreground">A lead can have up to {CUSTOM_FIELD_LIMIT} custom fields.</p>
      )}
    </div>
  );
};

export default CustomFieldsEditor;
