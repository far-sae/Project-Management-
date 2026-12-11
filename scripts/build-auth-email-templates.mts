// Writes the account email templates to supabase/templates/auth/, made from
// the app's own email layout, with a short guide on where to paste each one.
//
//   npx tsx scripts/build-auth-email-templates.mts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AUTH_TEMPLATES, authTemplateHtml } from '../src/lib/email/authTemplates';

const dir = join(process.cwd(), 'supabase', 'templates', 'auth');
mkdirSync(dir, { recursive: true });

for (const t of AUTH_TEMPLATES) writeFileSync(join(dir, `${t.file}.html`), authTemplateHtml(t), 'utf8');

const guide = [
  '# Account emails for Supabase (TaskCalendar look)',
  '',
  'Supabase sends these emails by itself. Paste each template once:',
  '',
  '1. Open the Supabase dashboard → **Authentication** → **Emails** (Templates).',
  '2. Choose the template named in the table.',
  '3. Put the subject in **Subject**.',
  '4. Open the file, copy everything, and paste it over the old **Message body** (the HTML source).',
  '5. Press **Save**.',
  '',
  '| Template in Supabase | Subject | File |',
  '|---|---|---|',
  ...AUTH_TEMPLATES.map((t) => `| ${t.dashboardName} | ${t.subject} | \`${t.file}.html\` |`),
  '',
  'Do not change the words in double curly brackets, like `{{ .ConfirmationURL }}`: Supabase fills them in.',
  '',
  'These files are made by `npx tsx scripts/build-auth-email-templates.mts`. Change the words in',
  '`src/lib/email/authTemplates.ts`, run it again, and paste again.',
  '',
].join('\n');
writeFileSync(join(dir, 'README.md'), guide, 'utf8');
console.log(`${AUTH_TEMPLATES.length} templates written to supabase/templates/auth/`);
