// Talking to a public web form (/api/lead-form): reading its wording and
// sending it. Used by a form's own page (/f/<id>) and by the homepage's
// "Send us a message". A refusal comes back as the server's own sentence.
import { FORM_FAILED_MESSAGE, type FormSubmission, type SubmitReply } from '../../api/_leadForm/shared/types';

export const leadFormEndpoint = (formId: string): string => `/api/lead-form?id=${encodeURIComponent(formId)}`;

export async function askLeadForm<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: 'no-store' });
  } catch {
    throw new Error(FORM_FAILED_MESSAGE);
  }
  let reply: unknown = null;
  try {
    reply = await response.json();
  } catch {
    reply = null;
  }
  if (!response.ok) {
    const sentence = (reply as { error?: unknown } | null)?.error;
    throw new Error(typeof sentence === 'string' && sentence.trim() ? sentence : FORM_FAILED_MESSAGE);
  }
  return reply as T;
}

/** Sends a form: a new lead (or a note on the lead with that email) for the form's owner. */
export const sendLeadForm = (formId: string, answers: FormSubmission): Promise<SubmitReply> =>
  askLeadForm<SubmitReply>(leadFormEndpoint(formId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(answers),
  });
