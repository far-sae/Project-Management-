// The account emails Supabase sends by itself: confirm a sign-up, reset a
// password, a sign-in link, a changed email address, an invitation, and a
// code to confirm it is you. Supabase keeps their templates in its dashboard
// (Authentication → Emails), so they are made here from the app's own email
// layout and written to supabase/templates/auth/ to be pasted there:
//
//   npx tsx scripts/build-auth-email-templates.mts
//
// {{ .ConfirmationURL }}, {{ .Token }}, {{ .Email }} and {{ .NewEmail }} are
// Supabase's own fill-in words; they are left exactly as written.
import { BRAND_BLUE, BRAND_NAME, serviceEmailHtml } from './appBrand';

export interface AuthTemplate {
  /** The file name, without ".html". */
  file: string;
  /** The template's name in the Supabase dashboard. */
  dashboardName: string;
  /** The subject line to paste. */
  subject: string;
  heading: string;
  /** The line an inbox shows next to the subject. */
  preheader: string;
  /** Paragraphs above the button, as HTML that is safe to send. */
  lines: string[];
  /** The button: its words. It opens {{ .ConfirmationURL }}. Left out for the code email. */
  button?: string;
  /** What to do when the person did not ask for this email. */
  notMe: string;
}

const LINK = '{{ .ConfirmationURL }}';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const AUTH_TEMPLATES: AuthTemplate[] = [
  {
    file: 'confirm-signup', dashboardName: 'Confirm sign up',
    subject: `Confirm your email for ${BRAND_NAME}`,
    heading: 'Confirm your email',
    preheader: `One press and your ${BRAND_NAME} account is ready.`,
    lines: [`Thank you for signing up to ${BRAND_NAME}.`, 'Press the button to confirm this email address. Then you can sign in.'],
    button: 'Confirm my email',
    notMe: 'If you did not sign up, you can ignore this email. No account is opened without this step.',
  },
  {
    file: 'reset-password', dashboardName: 'Reset password',
    subject: `Reset your ${BRAND_NAME} password`,
    heading: 'Choose a new password',
    preheader: 'The link works once, for a short time.',
    lines: ['We got a request to reset the password for <strong>{{ .Email }}</strong>.', 'Press the button to choose a new password. The link works once, for a short time.'],
    button: 'Choose a new password',
    notMe: 'If you did not ask for this, ignore this email. Your password stays the same.',
  },
  {
    file: 'magic-link', dashboardName: 'Magic link',
    subject: `Your sign-in link for ${BRAND_NAME}`,
    heading: 'Sign in',
    preheader: 'Press the button to sign in. No password needed.',
    lines: [`Press the button to sign in to ${BRAND_NAME} as <strong>{{ .Email }}</strong>. The link works once, for a short time.`],
    button: `Sign in to ${BRAND_NAME}`,
    notMe: 'If you did not ask to sign in, ignore this email. Nobody can get in without this link.',
  },
  {
    file: 'change-email', dashboardName: 'Change email address',
    subject: `Confirm your new email address for ${BRAND_NAME}`,
    heading: 'Confirm your new email address',
    preheader: 'One press and your new address is in use.',
    lines: ['You asked to change your email address from <strong>{{ .Email }}</strong> to <strong>{{ .NewEmail }}</strong>.', 'Press the button to confirm the new address.'],
    button: 'Confirm the new address',
    notMe: 'If you did not ask for this, ignore this email and your address stays as it is. It is a good idea to change your password too.',
  },
  {
    file: 'invite', dashboardName: 'Invite user',
    subject: `You are invited to ${BRAND_NAME}`,
    heading: 'You are invited',
    preheader: `Press the button to open your ${BRAND_NAME} account.`,
    lines: [`You have been invited to ${BRAND_NAME}, the place where a team keeps its projects, customers and work.`, 'Press the button to accept and choose your password.'],
    button: 'Accept the invitation',
    notMe: 'If you did not expect this invitation, you can ignore this email.',
  },
  {
    file: 'reauthentication', dashboardName: 'Reauthentication',
    subject: `Your ${BRAND_NAME} code`,
    heading: 'Confirm it is you',
    preheader: 'Your code to confirm it is you.',
    lines: ['Type this code in the app to confirm it is you:'],
    notMe: 'If this was not you, do not share the code with anybody, and change your password.',
  },
];

const paragraph = (html: string): string => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#111827">${html}</p>`;

const buttonHtml = (label: string): string =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px"><tr><td style="border-radius:8px;background:${BRAND_BLUE}"><a href="${LINK}" style="display:inline-block;padding:12px 24px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:8px">${label}</a></td></tr></table>
<p style="margin:0 0 4px;font-size:12px;line-height:1.5;color:#9ca3af">Button not working? Paste this link into your browser:<br><a href="${LINK}" style="color:#6b7280;word-break:break-all">${LINK}</a></p>`;

const codeHtml = `<p style="margin:8px 0 20px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#111827">{{ .Token }}</p>`;

/** One template as the whole page to paste into Supabase. */
export function authTemplateHtml(t: AuthTemplate): string {
  const contentHtml = [
    `<h1 style="margin:0 0 16px;font-family:${FONT};font-size:22px;line-height:1.3;font-weight:700;color:#111827">${t.heading}</h1>`,
    ...t.lines.map(paragraph),
    t.button ? buttonHtml(t.button) : codeHtml,
    `<p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#6b7280">${t.notMe}</p>`,
  ].join('\n');
  return serviceEmailHtml({
    title: t.heading,
    preheader: t.preheader,
    contentHtml,
    reason: `You are getting this email because of your ${BRAND_NAME} account.`,
  });
}
