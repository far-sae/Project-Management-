import type { RevealedPerson } from "./types.js";

/**
 * How a person bought from Apollo becomes a lead in the CRM. Shared by the
 * page (which adds the people somebody ticked) and the server (which adds the
 * people a saved search finds by itself), so both write the same lead.
 * Nothing here holds the Apollo key.
 */

/** What a lead's "Source" says when it came from Apollo. */
export const APOLLO_SOURCE = "Apollo";
/** The custom field that remembers which Apollo person a lead is, so nobody is paid for twice. */
export const APOLLO_ID_FIELD = "Apollo ID";
export const LINKEDIN_FIELD = "LinkedIn";
export const LOCATION_FIELD = "Location";
export const EMAIL_STATUS_FIELD = "Email status";
/** Whose number the lead's phone is: the person's own mobile or line, or their company's. */
export const PHONE_TYPE_FIELD = "Phone type";
export const COMPANY_PHONE = "Company";

/** A lead made from a person, ready for the CRM. */
export interface ProspectLead {
  apolloId: string;
  firstName: string;
  lastName: string | null;
  email: string;
  /** The company's number, which comes free with the person. Their own number, when asked for, arrives later. */
  phone: string | null;
  jobTitle: string | null;
  customFields: Record<string, string>;
  /** The company to find or create by name, with what Apollo knows about it. Null when there is none. */
  company: ({ name: string } & Record<string, unknown>) | null;
}

const place = (...parts: string[]): string => parts.map((p) => p.trim()).filter(Boolean).join(", ");

/** A company's name as it is compared: without regard to capitals or spacing. */
export const companyKeyOf = (name: string): string => name.replace(/\s+/g, " ").trim().toLowerCase();

export function leadOf(person: RevealedPerson): ProspectLead {
  const customFields: Record<string, string> = { [APOLLO_ID_FIELD]: person.id };
  if (person.linkedinUrl) customFields[LINKEDIN_FIELD] = person.linkedinUrl;
  const where = place(person.city, person.state, person.country);
  if (where) customFields[LOCATION_FIELD] = where;
  if (person.emailStatus) customFields[EMAIL_STATUS_FIELD] = person.emailStatus;
  const phone = person.company?.phone || null;
  if (phone) customFields[PHONE_TYPE_FIELD] = COMPANY_PHONE;

  const c = person.company;
  const company = c
    ? {
        name: c.name,
        ...(c.website ? { website: c.website } : {}),
        ...(c.industry ? { industry: c.industry } : {}),
        ...(c.phone ? { phone: c.phone } : {}),
        ...(c.city ? { city: c.city } : {}),
        ...(c.state ? { state: c.state } : {}),
        ...(c.country ? { country: c.country } : {}),
        ...(c.size ? { company_size: String(c.size) } : {}),
      }
    : null;

  return {
    apolloId: person.id,
    // A lead needs a first name: fall back to the part of the email before the @.
    firstName: person.firstName || person.email.split("@")[0] || "Unknown",
    lastName: person.lastName || null,
    email: person.email,
    phone,
    jobTitle: person.title || null,
    customFields,
    company,
  };
}
