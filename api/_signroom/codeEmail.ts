/**
 * The email with the six-digit code that opens an agreement or an invoice
 * link: the code in the subject (so it shows in the inbox list), what it
 * opens and from whom, the code large, and how long it works. The page
 * version escapes every word.
 */

/** Signroom's own sentence for an agreement's code. Kept word for word. */
export const LEGAL_CODE_LINE = "This verifies email access, not legal identity.";

const esc = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function codeEmail(p: { code: string; what: string; from: string; legal?: boolean }): { subject: string; text: string; html: string } {
  const intro = `Here is your code to open ${p.what} from ${p.from}:`;
  const after = "It works for 10 minutes. If you did not ask for it, you can ignore this email.";
  const text = ["Hi,", "", intro, "", p.code, "", after, ...(p.legal ? ["", LEGAL_CODE_LINE] : [])].join("\n");
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;font-family:Arial,Helvetica,sans-serif">
<tr><td style="padding:28px">
<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#1f2937">Hi,</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1f2937">${esc(intro)}</p>
<p style="margin:0 0 20px;text-align:center"><span style="display:inline-block;padding:14px 22px;border:1px solid #e5e7eb;border-radius:10px;background:#f9fafb;font-family:'Courier New',Courier,monospace;font-size:30px;font-weight:bold;letter-spacing:6px;color:#111827">${esc(p.code)}</span></p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280">${esc(after)}</p>
${p.legal ? `<p style="margin:14px 0 0;font-size:12px;line-height:1.5;color:#6b7280">${esc(LEGAL_CODE_LINE)}</p>` : ""}
</td></tr></table>
</td></tr></table>
</body></html>`;
  return { subject: `${p.code} is your verification code`, text, html };
}
