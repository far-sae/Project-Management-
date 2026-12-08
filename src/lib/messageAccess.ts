// Whom one person may write to with the Messages button (one-to-one
// messages). The owner chooses it on Team -> Pages: "Messages" on or off, and
// "Who they can message": everyone in the team, or only people in their
// projects. The owner is never limited. The database refuses the same
// messages (supabase/migrations/258_messages_access.sql, may_message), so this
// is only what the screens show.

/** A project as far as this needs it: its owner and the people on it. */
export type ProjectPeopleRow = {
  ownerId?: string | null;
  members?: Array<{ userId?: string | null; user_id?: string | null } | null> | null;
};

/** The people who are on a project with `me` (not `me`). */
export function projectPeopleOf(projects: ProjectPeopleRow[], me: string): Set<string> {
  const out = new Set<string>();
  for (const project of projects) {
    const people = new Set<string>();
    if (project.ownerId) people.add(project.ownerId);
    for (const m of project.members ?? []) {
      const id = m?.userId || m?.user_id;
      if (id) people.add(id);
    }
    if (!people.has(me)) continue;
    for (const id of people) if (id !== me) out.add(id);
  }
  return out;
}

export type MessageRule = {
  isOwner: boolean;
  /** "Messages" is on for this person. */
  on: boolean;
  /** "Who they can message" is "Everyone in the team". */
  anyone: boolean;
  /** The people of their projects; null while they are being read. */
  projectPeople: Set<string> | null;
  /** The people of the team whose Messages the owner switched off: they get no messages, from anybody. */
  closedPeople?: Set<string> | null;
};

/**
 * yes: may write. no: may not (the conversation is read-only). off: that person
 * has Messages off and gets no messages. checking: the projects are still being read.
 */
export type MayMessage = 'yes' | 'no' | 'off' | 'checking';

export function mayMessage(rule: MessageRule, userId: string): MayMessage {
  if (rule.closedPeople?.has(userId)) return 'off';
  if (rule.isOwner) return 'yes';
  if (!rule.on) return 'no';
  if (rule.anyone) return 'yes';
  if (!rule.projectPeople) return 'checking';
  return rule.projectPeople.has(userId) ? 'yes' : 'no';
}

/** What a conversation says when the person may not write in it any more. */
export const READ_ONLY_NOTE = 'You can read this conversation, but you cannot write to this person. Ask the owner of your team.';
/** Said when the database refuses a message. */
export const NOT_ALLOWED_MESSAGE = 'You cannot send messages to this person. Ask the owner of your team.';
/** Said when the person written to has Messages off. */
export const RECIPIENT_OFF_MESSAGE = 'This person cannot get messages right now.';
/** Said when somebody whose Messages are off tries to open a chat. */
export const MESSAGES_OFF_MESSAGE = 'Messages are switched off for you. Ask the owner of your team.';
