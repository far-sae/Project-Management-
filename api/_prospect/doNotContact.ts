import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The do-not-contact list of an organisation (migration 279): people who asked
 * to be deleted. Only salted hashes are kept, so the database is asked which
 * of some emails are on it; nobody can read the list as addresses.
 *
 * Returns the emails that are on the list, lowercase. Before the SQL is run,
 * and when the list cannot be read, the answer is "none": the database itself
 * still leaves such a person out when they are added, so nothing gets through.
 */
export async function doNotContactEmails(sb: SupabaseClient, organizationId: string, emails: string[]): Promise<Set<string>> {
  const asked = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))].slice(0, 2000);
  if (asked.length === 0) return new Set();
  try {
    const { data, error } = await sb.rpc("crm_do_not_contact_check", { p_org: organizationId, p_emails: asked, p_phones: [] });
    if (error) return new Set();
    const found = (data as { emails?: unknown } | null)?.emails;
    return new Set(Array.isArray(found) ? found.filter((e): e is string => typeof e === "string").map((e) => e.trim().toLowerCase()) : []);
  } catch {
    return new Set();
  }
}
