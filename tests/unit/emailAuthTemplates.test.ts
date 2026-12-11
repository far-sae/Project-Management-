// @vitest-environment node
// The sign-up, password and other account emails are sent by Supabase itself,
// from templates pasted into its dashboard. The templates are made from the
// app's own email layout, and kept as files to paste: this checks that the
// files are what the layout makes today, and that each has what it needs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUTH_TEMPLATES, authTemplateHtml } from '@/lib/email/authTemplates';

const DIR = join(process.cwd(), 'supabase', 'templates', 'auth');
const file = (name: string): string => readFileSync(join(DIR, `${name}.html`), 'utf8').replace(/\r\n/g, '\n');

describe('the account emails Supabase sends', () => {
  it('are the six kinds Supabase has a template for, each with a subject', () => {
    expect(AUTH_TEMPLATES.map((t) => t.file)).toEqual(['confirm-signup', 'reset-password', 'magic-link', 'change-email', 'invite', 'reauthentication']);
    for (const t of AUTH_TEMPLATES) {
      expect(t.subject.length, t.file).toBeGreaterThan(8);
      expect(t.subject, t.file).toContain('TaskCalendar');
      expect(t.dashboardName.length, t.file).toBeGreaterThan(3);
    }
  });

  it('carry TaskCalendar’s name, logo and footer, like every other email of the app', () => {
    for (const t of AUTH_TEMPLATES) {
      const html = authTemplateHtml(t);
      expect(html, t.file).toContain('https://taskcalendar.co.uk/logo.png');
      expect(html, t.file).toContain('Sent with TaskCalendar');
      expect(html, t.file).toContain('<!doctype html>');
    }
  });

  it('use the link or the code Supabase fills in, written so that Supabase can read it', () => {
    for (const t of AUTH_TEMPLATES) {
      const html = authTemplateHtml(t);
      if (t.file === 'reauthentication') {
        expect(html).toContain('{{ .Token }}');
        expect(html).not.toContain('{{ .ConfirmationURL }}');
      } else {
        // On the button and as a link to paste: twice.
        expect(html.split('{{ .ConfirmationURL }}').length - 1, t.file).toBeGreaterThanOrEqual(2);
      }
      // Nothing of a template is left half-written or escaped.
      expect(html, t.file).not.toMatch(/\{\{[^}]*&[a-z]+;[^}]*\}\}/);
      expect(html, t.file).not.toContain('undefined');
    }
    expect(authTemplateHtml(AUTH_TEMPLATES.find((t) => t.file === 'change-email')!)).toContain('{{ .NewEmail }}');
  });

  it('say plainly what to do when the person did not ask for the email', () => {
    for (const t of AUTH_TEMPLATES) expect(authTemplateHtml(t), t.file).toMatch(/If you did not|If this was not you/);
  });

  it('the files to paste are what the layout makes today (run: npx tsx scripts/build-auth-email-templates.mts)', () => {
    for (const t of AUTH_TEMPLATES) expect(file(t.file), t.file).toBe(authTemplateHtml(t));
  });
});
