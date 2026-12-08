// The projects of a team as far as "whom may I message" needs them: who owns
// each and who is on it. Row level security gives a person only the projects
// they may see (an admin sees all of them); the screen keeps only the ones the
// person is on (src/lib/messageAccess.ts, projectPeopleOf).
import { supabase } from '@/services/supabase/config';
import type { ProjectPeopleRow } from '@/lib/messageAccess';

type Row = Record<string, unknown>;

/** The people of the team whose Messages the owner switched off (258_messages_access.sql). Nobody on any failure. */
export async function fetchMessageClosedPeople(organizationId: string): Promise<string[]> {
  if (!organizationId) return [];
  const { data, error } = await supabase.rpc('message_closed_people', { p_org: organizationId });
  if (error || !Array.isArray(data)) return [];
  return (data as unknown[]).map((row) => (typeof row === 'string' ? row : String((row as Row)?.message_closed_people ?? ''))).filter(Boolean);
}

/** Nothing on any failure: the person then sees only the conversations they already have. */
export async function fetchMyProjectPeople(organizationId: string): Promise<ProjectPeopleRow[]> {
  if (!organizationId) return [];
  const { data, error } = await supabase.from('projects').select('owner_id, members').eq('organization_id', organizationId);
  if (error) return [];
  return ((data ?? []) as Row[]).map((r) => ({
    ownerId: typeof r.owner_id === 'string' ? r.owner_id : null,
    members: Array.isArray(r.members) ? (r.members as ProjectPeopleRow['members']) : [],
  }));
}
