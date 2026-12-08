// The person's time zone, for the AI page (so "next Friday" is their Friday).
// "Ask AI inside projects" and its server call are gone; the AI page does that now.

/** The person's own time zone, so "next Friday" is their Friday. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
