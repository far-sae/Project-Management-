import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  isAllowedLink,
  isValidEmail,
  renderInvitationEmail,
  renderNotificationEmail,
} from '@/supabase-functions/_shared/emailTemplates.ts';

const ORIGINS = ['https://taskcalendar.co.uk'];

describe('escapeHtml', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml(`<b>"Tom" & 'Jerry'</b>`)).toBe(
      '&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;',
    );
  });
});

describe('isAllowedLink', () => {
  it('accepts links on the app origin', () => {
    expect(isAllowedLink('https://taskcalendar.co.uk/accept-invite/abc', ORIGINS)).toBe(true);
  });
  it('rejects other sites, look-alike hosts and non-http schemes', () => {
    expect(isAllowedLink('https://evil.example/accept-invite/abc', ORIGINS)).toBe(false);
    expect(isAllowedLink('https://taskcalendar.co.uk.evil.example/x', ORIGINS)).toBe(false);
    expect(isAllowedLink('javascript:alert(1)', ORIGINS)).toBe(false);
    expect(isAllowedLink('not a url', ORIGINS)).toBe(false);
  });
  it('rejects everything when no origins are configured', () => {
    expect(isAllowedLink('https://taskcalendar.co.uk/x', [])).toBe(false);
  });
});

describe('isValidEmail', () => {
  it('accepts a normal address and rejects junk or header injection', () => {
    expect(isValidEmail('jane@client.com')).toBe(true);
    expect(isValidEmail('jane')).toBe(false);
    expect(isValidEmail('jane@client.com\nBcc: x@y.z')).toBe(false);
    expect(isValidEmail(`${'a'.repeat(250)}@x.com`)).toBe(false);
  });
});

describe('renderInvitationEmail', () => {
  const email = renderInvitationEmail({
    toEmail: 'jane@client.com',
    inviterName: 'Sam <script>',
    projectName: 'Website & App',
    inviteLink: 'https://taskcalendar.co.uk/accept-invite/tok123',
    role: 'member',
  });

  it('has a clear subject', () => {
    expect(email.subject).toBe('Invitation to join Website & App');
  });
  it('includes the accept link and expiry in both HTML and text', () => {
    expect(email.html).toContain('href="https://taskcalendar.co.uk/accept-invite/tok123"');
    expect(email.text).toContain('https://taskcalendar.co.uk/accept-invite/tok123');
    expect(email.text).toContain('This invitation expires in 7 days.');
    expect(email.html).toContain('Accept invitation');
  });
  it('escapes user-supplied names in the HTML', () => {
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('Sam &lt;script&gt;');
    expect(email.html).toContain('Website &amp; App');
  });
});

describe('renderNotificationEmail', () => {
  it('renders title, body and an optional button, escaped', () => {
    const email = renderNotificationEmail({
      title: 'New comment on <Task>',
      body: 'Looks good\nship it',
      actionUrl: 'https://taskcalendar.co.uk/project/p1',
    });
    expect(email.subject).toBe('New comment on <Task>');
    expect(email.html).toContain('New comment on &lt;Task&gt;');
    expect(email.html).toContain('Looks good<br>ship it');
    expect(email.html).toContain('href="https://taskcalendar.co.uk/project/p1"');
    expect(email.text).toContain('Looks good\nship it');
  });
  it('omits the button when there is no link', () => {
    const email = renderNotificationEmail({ title: 'Hi', body: 'x' });
    expect(email.html).not.toContain('Open in TaskCalendar');
    expect(email.html).not.toContain('Button not working?');
    // The only links left are the layout's own, to the site.
    expect(email.html.match(/href="[^"]*"/g)?.every((h) => h === 'href="https://taskcalendar.co.uk"')).toBe(true);
  });
});

describe('email design', () => {
  it('has an inbox preview line, the logo and a working layout in every client', () => {
    const email = renderNotificationEmail({
      title: 'Task assigned to you',
      body: 'Sam assigned you to "Fix login"',
      preheader: 'Fix login · Website · due Fri 13 Nov',
      eyebrow: 'Assigned',
      tone: 'brand',
      actionUrl: 'https://taskcalendar.co.uk/project/p1',
    });
    expect(email.html).toContain('Fix login · Website · due Fri 13 Nov');
    expect(email.html).toContain('display:none');
    expect(email.html).toContain('alt="TaskCalendar"');
    expect(email.html).toContain('role="presentation"');
    expect(email.html).toContain('Assigned');
    // copy-paste fallback for the button
    expect(email.html).toContain('>https://taskcalendar.co.uk/project/p1<');
  });

  it('colours the label by tone (red for overdue/urgent)', () => {
    const red = renderNotificationEmail({ title: 'Overdue', body: 'x', eyebrow: 'Overdue', tone: 'danger' });
    const green = renderNotificationEmail({ title: 'Done', body: 'x', eyebrow: 'Completed', tone: 'success' });
    expect(red.html).toContain('#b91c1c');
    expect(green.html).toContain('#15803d');
  });

  it('links to email settings when given, and says why you got it', () => {
    const email = renderNotificationEmail({
      title: 'Hi',
      body: 'x',
      footer: "You're on this task.",
      settingsUrl: 'https://taskcalendar.co.uk/settings',
    });
    expect(email.html).toContain('href="https://taskcalendar.co.uk/settings"');
    expect(email.text).toContain('Email settings: https://taskcalendar.co.uk/settings');
    expect(email.text).toContain("You're on this task.");
  });

  it('invitation names the role and shows who invited you', () => {
    const email = renderInvitationEmail({
      toEmail: 'jane@client.com',
      inviterName: 'Sam',
      projectName: 'Website',
      inviteLink: 'https://taskcalendar.co.uk/accept-invite/t',
      role: 'admin',
    });
    expect(email.html).toContain('Invitation');
    expect(email.text).toContain('Sam has invited you to join "Website" as an admin.');
  });

  it('says both roles in plain words when the team role is given', () => {
    const email = renderInvitationEmail({
      toEmail: 'priya@client.com',
      inviterName: 'Sam',
      projectName: 'Website',
      inviteLink: 'https://taskcalendar.co.uk/accept-invite/t',
      role: 'admin',
      teamRole: 'admin',
    });
    expect(email.text).toContain('Sam has invited you to join "Website".');
    expect(email.text).toContain('In the whole team you are an admin: you see and manage every project.');
    expect(email.text).toContain('In the project "Website" you are an admin.');
    expect(email.html).toContain('Role in the team');
    expect(email.html).toContain('Role in the project');
  });

  it('tells a viewer they can only look', () => {
    const email = renderInvitationEmail({
      toEmail: 'tom@client.com',
      inviterName: 'Dana',
      projectName: 'App',
      inviteLink: 'https://taskcalendar.co.uk/accept-invite/t',
      role: 'viewer',
      teamRole: 'viewer',
    });
    expect(email.text).toContain('In the whole team you are a viewer: you can look, but not change anything.');
    expect(email.text).toContain('In the project "App" you are a viewer.');
  });
});

describe("TaskCalendar's own mark on these emails", () => {
  const count = (whole: string, part: string): number => whole.split(part).length - 1;
  const LINE = 'Sent with TaskCalendar: https://taskcalendar.co.uk';
  const invitation = renderInvitationEmail({
    toEmail: 'elena@rossi.example',
    inviterName: 'Sam',
    projectName: 'Harbour Dental',
    inviteLink: 'https://taskcalendar.co.uk/accept-invite/t',
    role: 'member',
  });
  const notification = renderNotificationEmail({
    title: 'Task assigned to you',
    body: 'Sam assigned you to "Order chairs"',
    actionUrl: 'https://taskcalendar.co.uk/project/p1',
    footer: "You're getting this because you're on this task.",
    settingsUrl: 'https://taskcalendar.co.uk/settings',
  });

  it('is the shared layout: the logo and the name on top, the card, then the footer, once', () => {
    for (const email of [invitation, notification]) {
      const logo = email.html.indexOf('src="https://taskcalendar.co.uk/logo.png"');
      const heading = email.html.indexOf('<h1');
      const footer = email.html.indexOf('Sent with');
      expect(logo).toBeGreaterThan(-1);
      expect(heading).toBeGreaterThan(logo);
      expect(footer).toBeGreaterThan(heading);
      expect(count(email.html, 'Sent with')).toBe(1);
      expect(email.html).toContain('max-width:600px');
      expect(email.html).toContain('taskcalendar.co.uk</a>');
    }
  });

  it('keeps the line that says why the person got it, and the link to the email settings', () => {
    expect(notification.html).toContain('You&#39;re getting this because you&#39;re on this task.');
    expect(notification.html).toContain('>Email settings</a>');
    expect(invitation.html).toContain('This invitation expires in 7 days. If you weren&#39;t expecting this, you can ignore it.');
  });

  it('ends the plain text with the same line and the address', () => {
    expect(invitation.text.endsWith(LINE)).toBe(true);
    expect(notification.text.endsWith(LINE)).toBe(true);
    expect(count(notification.text, 'Sent with TaskCalendar')).toBe(1);
  });

  it('uses the blue of the app for the button and the label of an ordinary email', () => {
    expect(invitation.html).toContain('background:#0866FF');
    expect(invitation.html).not.toContain('#c2410c');
  });
});
