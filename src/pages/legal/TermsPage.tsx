import React from 'react';
import Navbar from '@/components/landing/Navbar';
import Footer from '@/components/landing/Footer';
import { Link } from 'react-router-dom';
import {
  LEGAL_COMPANY_NAME,
  LEGAL_CONTACT_EMAIL,
  LEGAL_LAST_UPDATED,
  LEGAL_PRODUCT_NAME,
  PRICE_CHANGE_NOTICE_DAYS,
} from '@/lib/legalBrand';

const H2: React.FC<{ id?: string; children: React.ReactNode }> = ({ id, children }) => (
  <h2 id={id} className="text-xl font-semibold text-foreground mt-10 mb-3 scroll-mt-28">{children}</h2>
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
const Mail = () => (
  <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="text-primary underline underline-offset-2">{LEGAL_CONTACT_EMAIL}</a>
);

const TermsPage = () => {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="pt-28 pb-16 px-4 sm:px-6 lg:px-8 max-w-4xl mx-auto">
        <p className="text-sm text-muted-foreground mb-2">Last updated: {LEGAL_LAST_UPDATED}</p>
        <h1 className="text-3xl sm:text-4xl font-extrabold text-foreground mb-4">Terms of Service</h1>
        <P>
          These Terms of Service (&quot;Terms&quot;) are an agreement between you and {LEGAL_COMPANY_NAME}{' '}
          (&quot;we&quot;, &quot;us&quot; or &quot;our&quot;) about your use of {LEGAL_PRODUCT_NAME}: our software for
          projects, sales (CRM), calls, email, social media, HR and payroll, booking, agreements and invoices, and the AI
          features that come with them (the &quot;Service&quot;), including our websites and apps.
        </P>
        <P>
          By creating an account, accepting an invitation or using the Service, you agree to these Terms, our{' '}
          <A to="/privacy">Privacy Policy</A> and our <A to="/cookies">Cookie Policy</A>. If you do not agree, do not use
          the Service. If you use the Service for an organisation, you confirm that you may agree to these Terms for it.
        </P>

        <H2>1. The Service</H2>
        <P>
          We provide the Service as it is available at the time. We may improve, change or remove features to keep it
          secure, reliable and useful. We do not promise that it will always be available or free of errors: maintenance,
          outages of the services we rely on, and events outside our control can affect it. We will not remove a feature
          you actively use without reasonable notice.
        </P>
        <P>Every plan opens every feature. The Service includes, among other things:</P>
        <UL>
          <li><B>Projects and work</B>: projects, tasks, views, files, comments, chat, calls and meetings in the app, reminders and notifications.</li>
          <li><B>CRM</B>: leads, companies, deals, follow-ups, notes, an inbox for replies, reports, automations and AI agents.</li>
          <li><B>Phone numbers and calls</B>: phone calls to and from phone numbers you rent through the Service. Calls are recorded (see section 6).</li>
          <li><B>Email campaigns</B> and sequences sent from mailboxes you connect.</li>
          <li><B>Social media</B>: writing, making pictures and videos with AI, and posting to the accounts you connect.</li>
          <li><B>Find leads</B>: searching licensed business contact data.</li>
          <li><B>Booking pages</B> where people outside your team book a time with you.</li>
          <li><B>Agreements and invoices</B>, including signing by electronic signature, quotes, receipts and reminders.</li>
          <li><B>HR and payroll</B>: people, leave, time, attendance, documents, pay runs and payslips.</li>
        </UL>

        <H2>2. Accounts</H2>
        <P>
          Give us true information when you sign up, and keep your sign-in details safe. You are responsible for what
          happens under your account, unless it was caused by our breach or serious negligence. Tell us at once if you
          think somebody else has used your account.
        </P>

        <H2>3. Organisations, workspaces and the people you invite</H2>
        <P>
          An account belongs to an organisation. Its owner controls who is in it, what each person can open, the plan,
          the credits and the data. When you invite people, you confirm you may share with them the data they will see,
          and that they will follow these Terms.
        </P>

        <H2>4. Acceptable use</H2>
        <P>You must not:</P>
        <UL>
          <li>break the law or anybody&apos;s rights, or use the Service to deceive, harass or harm people;</li>
          <li>upload unlawful, abusive or harmful content, or malware;</li>
          <li>send spam, or email, call or message people without a lawful basis (see section 6);</li>
          <li>try to break into, test or overload our systems, or get around limits or access controls;</li>
          <li>copy or take apart the Service, except where the law allows it;</li>
          <li>resell the Service without our written agreement.</li>
        </UL>
        <P>We may suspend or close access if we reasonably believe you broke this section or put others at risk.</P>

        <H2>5. Your content</H2>
        <P>
          What you put into the Service stays yours (&quot;Customer Content&quot;). You allow us to host, store, copy,
          process and show it only as needed to provide, secure and support the Service for you, including backups and
          meeting the law. You are responsible for having the right to use it.
        </P>

        <H2>6. Contacting people outside your team</H2>
        <P>
          Many features reach people outside your organisation: leads, clients, callers, people who book with you and
          people who sign your documents. For that data your organisation decides why and how it is used (you are the
          &quot;controller&quot;), and we act on your instructions (we are the &quot;processor&quot;). You are responsible
          for:
        </P>
        <UL>
          <li>having a lawful basis to contact each person, and following the rules for marketing email, calls and messages in their country (for example UK PECR and GDPR, the EU GDPR, and the US CAN-SPAM Act and telephone rules);</li>
          <li>honouring requests to stop. We add an unsubscribe link to campaign email and keep a do-not-email list, and you must not work around them;</li>
          <li>calls being <B>recorded</B>: the other person hears that the call is being recorded before you are connected. Where the law needs more than that, for example consent, you must get it;</li>
          <li>using data from <B>Find leads</B> lawfully, including telling people where you got their details when the law requires it;</li>
          <li>what you post to social media, which must also follow each platform&apos;s own rules.</li>
        </UL>
        <P>
          Nothing in the Service sends an email, an invoice, an agreement or a post on its own unless you or somebody in
          your team chose it: either by pressing send, or by switching on a feature that sends by itself (for example
          automatic reminders, which you can switch off).
        </P>

        <H2>7. AI features</H2>
        <P>
          Parts of the Service use AI to write, summarise, label, translate, plan and make pictures and videos. AI output
          can be wrong, out of date, incomplete or made up. Check it before you rely on it or send it to anybody. You are
          responsible for what you do with it. Do not use AI features to make content that is unlawful or that pretends
          to be a real person or business without their permission.
        </P>

        <H2 id="prices">8. Plans, credits and prices</H2>
        <P>
          <B>Plans.</B> The free plan has limits on people, projects and credits. Paid plans raise those limits. The
          current plans, prices and limits are on our <A to="/pricing">pricing page</A>. Paid plans are billed monthly or
          yearly in advance and renew automatically until you cancel. Prices are shown before you pay, with any tax that
          applies. Payments are handled by Stripe.
        </P>
        <P>
          <B>Credits.</B> Credits pay for things that cost money each time they are used, such as AI work, calls by the
          minute, emails sent, leads found, pictures and videos, and phone numbers. The app shows the credit cost before a
          paid action. A plan&apos;s monthly credits start again each month; what is left is not carried over. Credits you
          buy as a top-up do not run out at the end of the month and are used after the plan&apos;s credits. When your
          team is out of credits, paid actions stop until you top up.
        </P>
        <P>
          <B>Phone numbers.</B> A number you rent is paid for each month in credits, after the numbers your plan includes.
          If a number cannot be paid for, it is paused, and given back after 7 days without payment. Some countries need
          business details before a number can be used.
        </P>
        <P>
          <B>Price changes.</B> We may raise our prices in the future: the price of plans and extra seats, the price of
          credit packs, and the number of credits an action uses. If we do, we will tell the owner of your organisation
          by email and in the app at least {PRICE_CHANGE_NOTICE_DAYS} days before the new price applies.
        </P>
        <UL>
          <li>A new plan price applies from your next billing date after that notice; for a yearly plan, from your next yearly renewal. You keep the price you paid until then.</li>
          <li>If you do not want to pay the new price, you can cancel before the new price applies. You keep your plan until the end of the period you already paid for.</li>
          <li>Credits you have already bought keep their value: a new credit cost applies only to actions after the date we gave.</li>
          <li>If we lower a price, it may apply at once.</li>
        </UL>
        <P>
          <B>Cancelling and refunds.</B> You can cancel a paid plan at any time in Settings. It stays active until the
          end of the period you already paid for (the month, or the year for a yearly plan), then your organisation moves
          to the free plan. There are no refunds: not for the rest of a month or year you already paid for, not for
          unused credits, and not for credit packs you bought. Nothing here takes away rights you have by law as a
          consumer.
        </P>

        <H2>9. Agreements, invoices and electronic signatures</H2>
        <P>
          You can send agreements to be signed by electronic signature, and send quotes, invoices and receipts. We keep a
          record of how each document was sent and signed, so it can be shown later. Whether an electronic signature is
          valid for a particular document depends on the law that applies to it; some documents need a different form.
          The content of your documents, your prices and your taxes are your responsibility. We do not give legal or tax
          advice.
        </P>

        <H2>10. Payroll and HR</H2>
        <P>
          The HR and payroll features help you keep records and make payslips and files. Unless a licensed payroll partner
          is connected for your country, pay runs and their tax figures are estimates made from the figures you enter,
          and nothing is filed with a tax office for you. You are responsible for correct pay, tax and filings.
        </P>

        <H2>11. Other services you connect</H2>
        <P>
          You can connect other services, such as Google, Microsoft, email mailboxes, social media accounts, Slack and the
          Claude app. When you do, you allow {LEGAL_PRODUCT_NAME} to act for you with that service within the access you
          give, and you can disconnect it at any time. Those services have their own terms, for example the{' '}
          <a href="https://policies.google.com/terms" className="text-primary underline underline-offset-2" target="_blank" rel="noopener noreferrer">Google Terms of Service</a>{' '}
          and the{' '}
          <a href="https://developers.google.com/terms/api-services-user-data-policy" className="text-primary underline underline-offset-2" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>.
          We are not responsible for services we do not control.
        </P>

        <H2>12. Confidentiality</H2>
        <P>
          Each of us may see information of the other that is not public. We will both take reasonable care of it and not
          share it, except as these Terms allow, with permission, or when the law requires.
        </P>

        <H2>13. Data protection</H2>
        <P>
          How we handle personal data is described in our <A to="/privacy">Privacy Policy</A>. Where we process personal
          data for your organisation, we do so on your instructions, and you give the people concerned any notice the law
          requires.
        </P>

        <H2>14. Disclaimer</H2>
        <P>
          TO THE EXTENT THE LAW ALLOWS, THE SERVICE IS PROVIDED &quot;AS IS&quot; AND &quot;AS AVAILABLE&quot;, WITHOUT
          WARRANTIES OF ANY KIND, INCLUDING THAT IT IS FIT FOR A PARTICULAR PURPOSE OR WILL ALWAYS WORK WITHOUT ERRORS.
        </P>

        <H2>15. Limitation of liability</H2>
        <P>
          TO THE EXTENT THE LAW ALLOWS, NEITHER {LEGAL_COMPANY_NAME} NOR ITS SUPPLIERS ARE LIABLE FOR INDIRECT OR
          CONSEQUENTIAL LOSS, OR FOR LOSS OF PROFIT, REVENUE, DATA OR GOODWILL. OUR TOTAL LIABILITY FOR ALL CLAIMS ABOUT THE
          SERVICE OR THESE TERMS IS LIMITED TO THE GREATER OF (A) WHAT YOU PAID US IN THE 12 MONTHS BEFORE THE CLAIM AND
          (B) GBP £100. NOTHING IN THESE TERMS LIMITS LIABILITY THAT THE LAW DOES NOT ALLOW TO BE LIMITED, SUCH AS FOR
          DEATH OR PERSONAL INJURY CAUSED BY NEGLIGENCE, OR FOR FRAUD.
        </P>

        <H2>16. Indemnity</H2>
        <P>
          You will cover {LEGAL_COMPANY_NAME} for claims, damages and reasonable legal costs brought by others because of
          your Customer Content, your contacting of people, your breach of these Terms or your misuse of the Service,
          except where caused by our own breach or wilful misconduct.
        </P>

        <H2>17. Suspension and ending</H2>
        <P>
          You can stop using the Service at any time. We may suspend or end access for a breach of these Terms, a risk of
          harm, a legal requirement or unpaid fees. When access ends, we keep or delete data as described in the Privacy
          Policy and as the law requires. Parts of these Terms that by their nature should continue, will continue.
        </P>

        <H2>18. Changes to these Terms</H2>
        <P>
          We may change these Terms. We will post the new version here and change the &quot;Last updated&quot; date. For
          important changes we will also tell you by email or in the app before they apply. Price changes follow section
          8. If you keep using the Service after a change applies, you accept it; if you do not agree, stop using the
          Service and cancel.
        </P>

        <H2>19. Law and disputes</H2>
        <P>
          These Terms are governed by the law of England and Wales, and its courts decide disputes about them. If you are
          a consumer, you keep the protection of the law of the country where you live, and you may bring a claim there.
        </P>

        <H2>20. General</H2>
        <P>
          These Terms, the Privacy Policy and the Cookie Policy are the whole agreement between you and{' '}
          {LEGAL_COMPANY_NAME} about the Service. If a part is found invalid, the rest still applies. Not enforcing a part
          is not giving it up. You may not transfer these Terms without our consent; we may transfer them as part of a
          merger or sale of our business.
        </P>

        <H2>21. Contact</H2>
        <P>Questions about these Terms: <Mail />.</P>
      </main>
      <Footer />
    </div>
  );
};

export default TermsPage;
