import React from 'react';
import Navbar from '@/components/landing/Navbar';
import Footer from '@/components/landing/Footer';
import { Link } from 'react-router-dom';
import {
  LEGAL_COMPANY_NAME,
  LEGAL_CONTACT_EMAIL,
  LEGAL_LAST_UPDATED,
  LEGAL_PRODUCT_NAME,
  PRICE_CHANGE_SHORT,
} from '@/lib/legalBrand';

const H2: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h2 className="text-xl font-semibold text-foreground mt-10 mb-3">{children}</h2>
);
const H3: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="text-base font-semibold text-foreground mt-6 mb-2">{children}</h3>
);
const P: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-muted-foreground mb-4 leading-relaxed">{children}</p>
);
const UL: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ul className="list-disc pl-5 space-y-2 text-muted-foreground mb-4 leading-relaxed">{children}</ul>
);
const B: React.FC<{ children: React.ReactNode }> = ({ children }) => <strong className="text-foreground">{children}</strong>;
const A: React.FC<{ to: string; children: React.ReactNode }> = ({ to, children }) => (
  <Link to={to} className="text-primary underline underline-offset-2">{children}</Link>
);
const Out: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a href={href} className="text-primary underline underline-offset-2" target="_blank" rel="noopener noreferrer">{children}</a>
);
const Mail = () => (
  <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="text-primary underline underline-offset-2">{LEGAL_CONTACT_EMAIL}</a>
);

/** The outside services that handle personal data for the Service, and what each does. */
const PROCESSORS: Array<{ name: string; what: string }> = [
  { name: 'Supabase', what: 'database, sign-in, file storage and server functions' },
  { name: 'Vercel', what: 'hosting of the website and its server' },
  { name: 'Railway', what: 'the service that sends email campaigns and reads replies from connected mailboxes' },
  { name: 'Stripe', what: 'payments for plans, seats and credits' },
  { name: 'Resend', what: 'email sent by the app itself, such as invitations, codes, reminders and documents' },
  { name: 'Anthropic (Claude)', what: 'AI writing, agents, summaries, labels and translations' },
  { name: 'OpenAI', what: 'speech to text for meeting recordings, and some AI features' },
  { name: 'Runway', what: 'AI pictures and videos' },
  { name: 'Twilio', what: 'phone numbers, phone calls and call recordings' },
  { name: 'LiveKit', what: 'video and audio calls and meetings in the app' },
  { name: 'People Data Labs', what: 'business contact data for Find leads and buying signals' },
  { name: 'MillionVerifier', what: 'checking that email addresses exist' },
  { name: 'Post for Me', what: 'posting to the social media accounts you connect' },
  { name: 'Cloudmersive', what: 'turning uploaded documents into text' },
  { name: 'Cloudflare (Turnstile)', what: 'checking that a person, not a robot, sends a public form' },
  { name: 'Mailivery and MailReach', what: 'warming up mailboxes, only when you switch it on' },
  { name: 'Google', what: 'sign-in with Google, the Gmail, Calendar and Meet connections you choose, and Google Analytics if you allow analytics cookies' },
  { name: 'Microsoft', what: 'the Outlook and Microsoft 365 mailbox connections you choose' },
  { name: 'Slack', what: 'notices to a Slack channel, only when you connect it' },
];

const PrivacyPolicyPage = () => {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="pt-28 pb-16 px-4 sm:px-6 lg:px-8 max-w-4xl mx-auto">
        <p className="text-sm text-muted-foreground mb-2">Last updated: {LEGAL_LAST_UPDATED}</p>
        <h1 className="text-3xl sm:text-4xl font-extrabold text-foreground mb-4">Privacy Policy</h1>
        <P>
          This Privacy Policy explains how {LEGAL_COMPANY_NAME} (&quot;we&quot;, &quot;us&quot; or &quot;our&quot;)
          collects, uses, shares and protects personal data when you use {LEGAL_PRODUCT_NAME} (the &quot;Service&quot;):
          projects, CRM, calls, email, social media, booking pages, agreements and invoices, HR and payroll, and the AI
          features that come with them. We aim to follow the UK and EU General Data Protection Regulation (GDPR) and the
          other data protection laws that apply.
        </P>

        <H2>1. Who is responsible</H2>
        <P>
          For data about you as a user of the Service (your account, your billing, how you use the Service) we are the
          controller. For data your organisation puts into the Service about other people (your leads, clients, callers,
          people who book with you, people who sign your documents, your staff) your organisation is the controller, and
          we process it for your organisation as its processor, under our <A to="/terms">Terms</A>. Questions:{' '}
          <Mail />.
        </P>

        <H2>2. Children</H2>
        <P>
          The Service is for businesses and adults. We do not knowingly collect data from children under 16. If you think
          we have, contact us and we will delete it.
        </P>

        <H2>3. What we collect</H2>
        <UL>
          <li><B>Account data.</B> Name, email address, profile picture, organisation and workspace, role, and sign-in data (passwords are stored only as secure hashes by our sign-in provider; passkeys and two-factor settings if you use them).</li>
          <li><B>Your work.</B> Projects, tasks, comments, chat messages, files, notes, CRM records, documents, posts and everything else you and your team put into the Service.</li>
          <li><B>Contacts of your organisation.</B> Names, email addresses, phone numbers, job titles, companies, messages and history of your leads and clients, including data you import or find with Find leads.</li>
          <li><B>Calls and meetings.</B> Call details (numbers, times, length), call <B>recordings and transcripts</B> of phone calls, and, when you record a meeting, its recording, transcript and AI summary.</li>
          <li><B>Email.</B> Emails you send through the Service, replies that come back to connected mailboxes, opens and clicks of campaign emails, and unsubscribe requests.</li>
          <li><B>Booking pages.</B> When somebody books on a <B>booking page</B>: their name, email address, phone number if asked, their answers and the time they chose.</li>
          <li><B>Agreements and invoices.</B> The documents, who received and signed them, and a record of how they were signed (time, IP address and browser), kept as evidence.</li>
          <li><B>HR and payroll.</B> Staff details, leave, time and attendance, documents, pay, tax numbers and payslips that your organisation enters.</li>
          <li><B>Billing.</B> Your plan, seats, credits and payments. Card details are handled by Stripe; we do not see your full card number.</li>
          <li><B>Technical data.</B> IP address, browser and device, logs and security records, and, if you allow analytics cookies, usage statistics (see our <A to="/cookies">Cookie Policy</A>).</li>
          <li><B>Messages to us.</B> What you send to support or through our contact form.</li>
        </UL>

        <H2>4. Why we use it, and our legal bases</H2>
        <UL>
          <li><B>To provide the Service</B> you signed up for, including sending the emails, calls, posts and reminders you ask for (contract).</li>
          <li><B>To keep the Service and its users safe</B>, prevent fraud and abuse, and fix problems (legitimate interests).</li>
          <li><B>To take payments</B> and keep accounting records (contract and legal obligation).</li>
          <li><B>To tell you about the Service</B>: important changes, security notices, and price changes (legitimate interests).</li>
          <li><B>To improve the Service</B> in a proportionate way, and analytics only if you allow it (legitimate interests and consent).</li>
          <li><B>To meet the law</B>, for example tax records and lawful requests (legal obligation).</li>
        </UL>
        <P>For data we process for your organisation, your organisation chooses the purpose and the legal basis.</P>

        <H2>5. AI features</H2>
        <P>
          When you use an AI feature, the text, files or recordings needed for it are sent to the AI provider that does
          the work (see section 6). We use these providers through their business (API) services. Under those terms,
          Anthropic and OpenAI do not use the data we send to train their models. We do not send your data to AI
          providers for any purpose other than the feature you use. AI results may be wrong; check them before you
          rely on them.
        </P>

        <H2>6. Who we share data with</H2>
        <P>
          We do not sell personal data. We share it only with the service providers below, who process it for us under
          contracts, and only as needed for the parts of the Service you use:
        </P>
        <UL>
          {PROCESSORS.map((p) => (
            <li key={p.name}><B>{p.name}</B>: {p.what}.</li>
          ))}
        </UL>
        <P>
          When you connect your own account at another service (for example a mailbox, social media account or the
          Claude app), data you choose to send there is handled under that service&apos;s own terms. We may also share
          data when the law requires it, to protect people&apos;s rights and safety, or as part of a sale or merger of our
          business, with the same protection.
        </P>

        <H3>Google user data</H3>
        <P>
          When you connect a Google account, we ask only for the access the feature needs, and our use and transfer of
          data received from Google APIs follows the{' '}
          <Out href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</Out>,
          including its Limited Use rules. Access tokens are encrypted at rest and never sent to the browser. We do not
          sell Google user data, use it for advertising, or use it to train AI models. You can remove our access at{' '}
          <Out href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</Out>; we then delete the
          stored tokens within 30 days.
        </P>

        <H2>7. International transfers</H2>
        <P>
          Our providers may process data in the UK, the European Economic Area, the United States and other countries.
          When data leaves the UK or the EEA for a country without an adequacy decision, we rely on safeguards such as the
          standard contractual clauses or the UK International Data Transfer Addendum.
        </P>

        <H2>8. How long we keep data</H2>
        <UL>
          <li>We keep your organisation&apos;s data while your account is open, and delete it when your organisation deletes it or closes the account, apart from backups, which are overwritten over time.</li>
          <li>Signed agreements, their evidence records, invoices and payment records are kept as long as the law and the evidence require, also after other data is deleted.</li>
          <li>When your organisation deletes a person everywhere, we keep only a one-way code of their email address and phone number on a <B>do-not-contact</B> list, so they are not added again. It cannot be turned back into the address.</li>
          <li>Unsubscribe and do-not-email records are kept so the person is not emailed again.</li>
          <li>Security and billing records are kept as long as needed for security, disputes and the law.</li>
        </UL>

        <H2>9. Security</H2>
        <P>
          We use technical and organisational measures to protect data, including encryption in transit, encryption of
          stored access tokens and secrets, access controls inside each organisation, and records of important actions. No
          system is perfectly secure; please use a strong password, and passkeys or two-factor sign-in.
        </P>

        <H2>10. Your rights</H2>
        <P>
          Depending on where you live, you can ask to see, correct, delete, restrict or move your personal data, object to
          some uses, and withdraw consent you gave. Write to <Mail />. If your data was put into the Service by an
          organisation that uses it (for example you are one of its leads or staff), please contact that organisation
          first; we will help it answer you. You can also complain to a data protection authority; in the UK this is the
          Information Commissioner&apos;s Office (ico.org.uk).
        </P>

        <H2>11. Emails from us</H2>
        <P>
          We send emails about your account, security, billing, reminders and notices you choose in Settings. You can
          switch most reminders and notices off in Settings → Notifications. Messages about security, billing and changes
          to the Service or its prices are sent regardless, because they matter for your account.
        </P>

        <H2>12. Prices</H2>
        <P>
          {PRICE_CHANGE_SHORT} How that works is in section 8 of our <A to="/terms">Terms</A>.
        </P>

        <H2>13. Cookies</H2>
        <P>
          We use cookies that are needed to sign in and to keep the Service working, and analytics cookies only if you
          allow them. See our <A to="/cookies">Cookie Policy</A>.
        </P>

        <H2>14. Changes to this policy</H2>
        <P>
          We may update this policy. We will post the new version here and change the &quot;Last updated&quot; date, and
          tell you by email or in the app when a change is important.
        </P>

        <H2>15. Contact</H2>
        <P>Questions about this Privacy Policy or your data: <Mail />.</P>
        <p className="text-muted-foreground mb-4 leading-relaxed text-sm border-l-2 border-border pl-4">
          This policy explains how we handle data. It is not legal advice for your own organisation.
        </p>
      </main>
      <Footer />
    </div>
  );
};

export default PrivacyPolicyPage;
