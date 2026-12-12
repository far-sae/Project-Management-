/**
 * The words of the agreement emails: the invitation to sign, "it is signed"
 * to each person who signed, and the note to the sender. Each as plain text
 * and as a page with one button; a document sent to read has no button, its
 * PDF is attached. Every word on the page is escaped.
 *
 * When the sender wrote a message, the email is that message as written: no
 * greeting and no line of ours is put around it (they wrote their own). Only
 * what the person needs in order to act stays: the button to sign, and the
 * note about the code. Our own words are used when nothing was written.
 */

const esc = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** "elena" → "Elena": a greeting starts with a capital. */
const greet = (name: string): string => {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first ? `Hi ${first.charAt(0).toUpperCase()}${first.slice(1)},` : "Hi,";
};

type Page = { greeting?: string; lines: string[]; button?: { label: string; url: string }; small?: string };

function page(p: Page): string {
  const para = (text: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#1f2937">${esc(text).replace(/\r\n|\r|\n/g, "<br>")}</p>`;
  const button = p.button
    ? `\n<a href="${esc(p.button.url)}" style="display:inline-block;margin:4px 0 16px;background:#1a73e8;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 26px;border-radius:8px">${esc(p.button.label)}</a>`
    : "";
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;font-family:Arial,Helvetica,sans-serif">
<tr><td style="padding:28px">
${p.greeting ? para(p.greeting) : ""}${p.lines.map(para).join("")}${button}${
    p.small ? `\n<p style="margin:0;font-size:12px;line-height:1.5;color:#6b7280">${esc(p.small)}</p>` : ""
  }
</td></tr></table>
</td></tr></table>
</body></html>`;
}

function text(p: Page): string {
  return [
    ...(p.greeting ? [p.greeting] : []),
    ...p.lines,
    ...(p.button ? [`${p.button.label}: ${p.button.url}`] : []),
    ...(p.small ? [p.small] : []),
  ].join("\n\n");
}

const both = (p: Page) => ({ text: text(p), html: page(p) });

/** The invitation to sign: the sender's own message when they wrote one, otherwise our words; then the button. */
export function inviteEmail(p: { name: string; company: string; title: string; message: string; link: string }) {
  const own = p.message.trim();
  return both({
    ...(own ? { lines: [own] } : { greeting: greet(p.name), lines: [`${p.company} has sent you “${p.title}” to review and sign.`] }),
    button: { label: "Review and sign", url: p.link },
    small: "You confirm your email with a short code first. Signing takes about a minute.",
  });
}

/**
 * The automatic reminder to a signer who has not signed yet: 2 days before the
 * deadline, and on the deadline day (`lastDay`). `deadline` is the day in
 * words ("14 December 2026"). Fixed words: the sender's own message is not
 * repeated, it went with the invitation.
 */
export function signReminderEmail(p: { name: string; company: string; title: string; deadline: string; lastDay: boolean; link: string }) {
  return {
    subject: `Reminder: please sign ${p.title} by ${p.deadline}`,
    ...both({
      greeting: greet(p.name),
      lines: [
        `This is a short reminder from ${p.company}.`,
        p.lastDay
          ? `Today (${p.deadline}) is the last day to sign “${p.title}”.`
          : `“${p.title}” is waiting for your signature. Please sign it by ${p.deadline}.`,
      ],
      button: { label: "Review and sign", url: p.link },
      small: "You confirm your email with a short code first. Signing takes about a minute. If you have already signed, please ignore this email.",
    }),
  };
}

/**
 * The sender moved the deadline (and said yes to telling the signers). The
 * link is a fresh one: only a hash of a link is kept, so the one sent before
 * cannot be written out again. While the agreement was waiting, that old link
 * still works; when it had expired (`reopened`), the old link stopped.
 */
export function deadlineEmail(p: { name: string; company: string; title: string; deadline: string; reopened: boolean; link: string }) {
  return {
    subject: `New deadline: ${p.title}`,
    ...both({
      greeting: greet(p.name),
      lines: [
        `${p.company} has changed the deadline.`,
        p.reopened
          ? `The deadline to sign “${p.title}” is now ${p.deadline}. The link we sent before has stopped working. Please use this one.`
          : `The deadline to sign “${p.title}” is now ${p.deadline}. Your link still works. You can also use this one.`,
      ],
      button: { label: "Review and sign", url: p.link },
      small: "You confirm your email with a short code first. Signing takes about a minute. If you have already signed, please ignore this email.",
    }),
  };
}

/** To each person who signed (and each copy): it is done, and where the signed copy is. */
export function completedEmail(p: { name: string; company: string; title: string; link: string }) {
  return both({
    greeting: greet(p.name),
    lines: [`“${p.title}” has been signed. Thank you.`, `Your copy from ${p.company} is ready to download.`],
    button: { label: "Download the signed copy", url: p.link },
    small: "You confirm your email with a short code first. The signed PDF and the completion record are there.",
  });
}

/**
 * A document sent to read ("No signature needed"): the PDF is attached, and
 * that is all. No link, nothing to open. The sender's own message goes alone;
 * our words are used only when they wrote nothing.
 */
export function readEmail(p: { name: string; company: string; title: string; message: string }) {
  const own = p.message.trim();
  if (own) return both({ lines: [own] });
  return both({
    greeting: greet(p.name),
    lines: [`${p.company} has sent you “${p.title}” to read.`, "No signature is asked for."],
    small: "The PDF is attached to this email.",
  });
}

/** To the sender: everybody signed. */
export function senderNoticeEmail(p: { title: string; link: string }) {
  return both({
    greeting: "Hi,",
    lines: [`“${p.title}” has been signed by everyone.`],
    button: { label: "Open the agreement", url: p.link },
    small: "The signed PDF and the completion record are on the agreement's page.",
  });
}
