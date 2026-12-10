import React, { useId, useState } from "react";
import { CheckCircle2, Loader2, Mail, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { publicMessage } from "@/lib/publicError";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legalBrand";
import { sendLeadForm } from "@/lib/leadFormSend";
import { PILL, WRAP } from "@/components/landing/palette";
import { useInViewOnce } from "@/components/landing/useInViewOnce";
import {
  COMPANY_MAX, EMAIL_MAX, FORM_FAILED_MESSAGE, FORM_GONE_MESSAGE, MESSAGE_MAX, NAME_MAX,
} from "../../../api/_leadForm/shared/types";

// "Send us a message": a visitor writes to us from the homepage. The message
// goes into one of our own CRM web forms (its id in VITE_CONTACT_FORM_ID), so
// it arrives as a lead with a notification. With no form set, or one that is
// switched off, Send opens the visitor's email app with the message written
// out to our address, so a message is never lost.

const SUBJECT = "Message from the TaskCalendar website";

function mailtoOf(name: string, email: string, company: string, message: string): string {
  const body = [message, "", `Name: ${name}`, `Email: ${email}`, ...(company ? [`Company: ${company}`] : [])].join("\n");
  return `mailto:${LEGAL_CONTACT_EMAIL}?subject=${encodeURIComponent(SUBJECT)}&body=${encodeURIComponent(body)}`;
}

const ContactSection: React.FC = () => {
  const id = useId();
  const { ref, seen } = useInViewOnce<HTMLDivElement>();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [message, setMessage] = useState("");
  /** A field people never see. Whatever fills it in is not a person. */
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const byEmail = () => {
    window.open(mailtoOf(name.trim(), email.trim(), company.trim(), message.trim()), "_self");
    setDone("Your email app opened with your message. Press Send there and it reaches us.");
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    const formId = String(import.meta.env.VITE_CONTACT_FORM_ID ?? "").trim();
    if (!formId) return byEmail();
    setBusy(true);
    try {
      const reply = await sendLeadForm(formId, { name, email, company, message, website });
      setDone(reply.thankYou || "Thank you. Your message reached us.");
    } catch (err) {
      // Our form is switched off: the email app still gets the message to us.
      if (err instanceof Error && err.message === FORM_GONE_MESSAGE) byEmail();
      else setProblem(publicMessage(err, FORM_FAILED_MESSAGE));
    } finally {
      setBusy(false);
    }
  };

  const rise = (delay: string) => cn(
    "transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transform-none motion-reduce:duration-200",
    delay,
    seen ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0",
  );

  return (
    <section id="contact" className="scroll-mt-[4.5rem]">
      <div ref={ref} className={cn(WRAP, "grid gap-10 pb-20 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 lg:pb-28")}>
        <div className={cn("flex flex-col justify-center", rise(""))}>
          <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-5xl">Send us a message</h2>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-muted-foreground">
            A question about TaskCalendar, a plan for a bigger team, or help to get started? Write to us and we will get back to you by email.
          </p>
          <a
            href={`mailto:${LEGAL_CONTACT_EMAIL}`}
            className="mt-6 inline-flex items-center gap-2 self-start text-base font-medium text-foreground underline-offset-4 hover:underline"
          >
            <Mail className="h-4 w-4 text-primary" aria-hidden="true" />
            {LEGAL_CONTACT_EMAIL}
          </a>
        </div>

        <div className={cn("rounded-[2rem] border border-border bg-card p-6 sm:p-8", rise("delay-100"))}>
          {done ? (
            <div role="status" className="flex flex-col items-start gap-3 py-6">
              <CheckCircle2 className="h-8 w-8 text-primary" aria-hidden="true" />
              <p className="text-lg font-medium text-foreground">{done}</p>
            </div>
          ) : (
            <form className="relative grid gap-4 sm:grid-cols-2" onSubmit={(e) => void send(e)}>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-name`}>Your name</Label>
                <Input id={`${id}-name`} required maxLength={NAME_MAX} autoComplete="name" value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-email`}>Email</Label>
                <Input id={`${id}-email`} type="email" required maxLength={EMAIL_MAX} autoComplete="email" value={email} disabled={busy} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <Label htmlFor={`${id}-company`}>Company (optional)</Label>
                <Input id={`${id}-company`} maxLength={COMPANY_MAX} autoComplete="organization" value={company} disabled={busy} onChange={(e) => setCompany(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <Label htmlFor={`${id}-message`}>Message</Label>
                <Textarea id={`${id}-message`} required rows={5} maxLength={MESSAGE_MAX} value={message} disabled={busy} onChange={(e) => setMessage(e.target.value)} />
              </div>
              {/* Off screen and out of the tab order: only a robot fills it in. */}
              <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                <label htmlFor={`${id}-website`}>Website</label>
                <input id={`${id}-website`} name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </div>
              {problem && <p role="alert" className="text-sm text-destructive sm:col-span-2">{problem}</p>}
              <div className="sm:col-span-2">
                <Button type="submit" size="lg" className={PILL} disabled={busy}>
                  {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
                  Send message
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
};

export default ContactSection;
