/**
 * Whether the words of an email ask the person to sign. A document sent only
 * to read ("No signature needed") must not go out with such an email: the
 * person would look for something to sign. Used by the editor, which says so
 * while the email is written, and by the server, which refuses the send.
 * Nothing here holds a secret or reads a request.
 */

/** "No signature is needed", "nothing to sign": words about signing that do not ask for it. */
const NOT_SIGNING = /\b(?:no|not|nothing|never|without|don['’]?t|doesn['’]?t|needn['’]?t)\b[^.!?\n]{0,25}?\bsign\w*/gi;
const SIGNING = /\b(?:e-?)?(?:counter-?)?sign(?:s|ed|ing|ature|atures)?\b/i;

/** True for "review and sign online" or "once you have signed"; false for "no signature is needed". */
export const asksToSign = (text: string): boolean => SIGNING.test(text.replace(NOT_SIGNING, " "));

export const SIGN_WORDS_MESSAGE =
  "Your email asks the person to sign, but this document needs no signature. Change the subject or the message on the Recipients step.";
