import React, { useState } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { FREE_PLAN_SUMMARY } from "@/types/subscription";
import { WRAP } from "@/components/landing/palette";

// What a visitor asks before signing up. Every answer is true of the app today.
const questions: Array<{ q: string; a: string }> = [
  {
    q: "Is there a free plan?",
    a: `Yes. ${FREE_PLAN_SUMMARY}. You do not need a card, and you can stay on it for as long as you like.`,
  },
  {
    q: "Do I get every feature on the free plan?",
    a: "Yes. Every plan opens every feature. The plans differ only in how many people, projects and AI credits you get.",
  },
  {
    q: "What are AI credits?",
    a: "Work the AI does for you, like drafting an agreement or writing an email, uses credits. Every plan gives you credits each month, and the bigger plans give more.",
  },
  {
    q: "Can my clients sign agreements online?",
    a: "Yes. Your client gets a link by email, opens it with a code we send them, and signs on a phone or a computer. You can also send a document that only needs to be read, with no signature.",
  },
  {
    q: "Can I choose what each person in my team sees?",
    a: "Yes. The owner switches each page on or off for each person: CRM, calls, email, social media, HR and more. Pay and payroll stay private unless the owner opens them.",
  },
  {
    q: "Is my data safe?",
    a: "Each company’s data is kept apart from every other, and sign-ins are encrypted. We do not sell your data.",
  },
  {
    q: "Can I cancel?",
    a: "Yes, at any time. You then stay on your plan until the end of the time you paid for.",
  },
];

const FaqSection: React.FC = () => {
  const [open, setOpen] = useState<number | null>(null);

  return (
    <section id="faq" className="scroll-mt-[4.5rem]">
      <div className={cn(WRAP, "py-20 lg:py-28")}>
        <h2 className="text-center text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-5xl">
          Good to know before you start.
        </h2>

        <div className="mx-auto mt-12 flex max-w-3xl flex-col gap-3">
          {questions.map((item, i) => {
            const isOpen = open === i;
            return (
              <div key={item.q} className={cn("overflow-hidden rounded-2xl border bg-card transition-colors duration-150", isOpen ? "border-primary/50" : "border-border")}>
                <h3>
                  <button
                    type="button"
                    id={`faq-q-${i}`}
                    aria-expanded={isOpen}
                    aria-controls={`faq-a-${i}`}
                    onClick={() => setOpen(isOpen ? null : i)}
                    className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left text-base font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {item.q}
                    <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors duration-150", isOpen ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}>
                      <Plus className={cn("h-4 w-4 transition-transform duration-200 ease-out", isOpen && "rotate-45")} aria-hidden="true" />
                    </span>
                  </button>
                </h3>
                <div
                  id={`faq-a-${i}`}
                  role="region"
                  aria-labelledby={`faq-q-${i}`}
                  hidden={!isOpen}
                  className="px-6 pb-6 text-sm leading-relaxed text-muted-foreground"
                >
                  {item.a}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

export default FaqSection;
