import React, { useState } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { FREE_PLAN_SUMMARY } from "@/types/subscription";
import { Frame, PAD } from "@/components/landing/Frame";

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
    <section id="faq" className="scroll-mt-14 border-b border-border">
      <Frame marks className="grid lg:grid-cols-[1fr_2fr]">
        <div className={`pb-8 pt-16 lg:py-24 ${PAD}`}>
          <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-4xl">
            Good to know
            <br />
            before you start.
          </h2>
        </div>

        <div className="border-t border-border lg:border-l lg:border-t-0">
          {questions.map((item, i) => {
            const isOpen = open === i;
            return (
              <div key={item.q} className="border-b border-border last:border-0">
                <h3>
                  <button
                    type="button"
                    id={`faq-q-${i}`}
                    aria-expanded={isOpen}
                    aria-controls={`faq-a-${i}`}
                    onClick={() => setOpen(isOpen ? null : i)}
                    className={`flex w-full items-center justify-between gap-4 py-5 text-left text-base font-medium text-foreground transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(hover:hover)]:hover:bg-surface-2 ${PAD}`}
                  >
                    {item.q}
                    <Plus
                      className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out", isOpen && "rotate-45")}
                      aria-hidden="true"
                    />
                  </button>
                </h3>
                <div
                  id={`faq-a-${i}`}
                  role="region"
                  aria-labelledby={`faq-q-${i}`}
                  hidden={!isOpen}
                  className={`max-w-2xl pb-6 text-sm leading-relaxed text-muted-foreground ${PAD}`}
                >
                  {item.a}
                </div>
              </div>
            );
          })}
        </div>
      </Frame>
    </section>
  );
};

export default FaqSection;
