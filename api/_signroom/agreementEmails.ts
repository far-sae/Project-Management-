/**
 * The words of the agreement emails: the invitation to sign, "it is signed"
 * to each person who signed, and the note to the sender. Each as plain text
 * and as a page with one button. Every word on the page is escaped.
 */

const esc = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** "elena" → "Elena": a greeting starts with a capital. */
const greet = (name: string): string => {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first ? `Hi ${first.charAt(0).toUpperCase()}${first.slice(1)},` : "Hi,";
};

type Page = { greeting: string; lines: string[]; button: { label: string; url: string }; small: string };

function page(p: Page): string {
  const para = (text: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#1f2937">${esc(text).replace(/\r\n|\r|\n/g, "<br>")}</p>`;
  const url = esc(p.button.url);
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;font-family:Arial,Helvetica,sans-serif">
<tr><td style="padding:28px">
${para(p.greeting)}${p.lines.map(para).join("")}
<a href="${url}" style="display:inline-block;margin:4px 0 16px;background:#1a73e8;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 26px;border-radius:8px">${esc(p.button.label)}</a>
<p style="margin:0;font-size:12px;line-height:1.5;color:#6b7280">${esc(p.small)}</p>
</td></tr></table>
</td></tr></table>
</body></html>`;
}

function text(p: Page): string {
  return [p.greeting, "", ...p.lines.flatMap((l) => [l, ""]), `${p.button.label}: ${p.button.url}`, "", p.small].join("\n");
}

const both = (p: Page) => ({ text: text(p), html: page(p) });

/** The invitation to sign. The sender's own note, when there is one, comes after what is asked. */
export function inviteEmail(p: { name: string; company: string; title: string; message: string; link: string }) {
  return both({
    greeting: greet(p.name),
    lines: [`${p.company} has sent you “${p.title}” to review and sign.`, ...(p.message.trim() ? [p.message.trim()] : [])],
    button: { label: "Review and sign", url: p.link },
    small: "You confirm your email with a short code first. Signing takes about a minute.",
  });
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

/** A document sent to read ("No signature needed"): the PDF is attached, and the link opens it online too. */
export function readEmail(p: { name: string; company: string; title: string; message: string; link: string }) {
  return both({
    greeting: greet(p.name),
    lines: [`${p.company} has sent you “${p.title}” to read.`, "No signature is asked for.", ...(p.message.trim() ? [p.message.trim()] : [])],
    button: { label: "Open the document", url: p.link },
    small: "The PDF is attached to this email. To open it online, you confirm your email with a short code first.",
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
