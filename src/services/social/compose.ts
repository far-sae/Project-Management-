/**
 * "Write it for me" in the New post window: a few words go to the server,
 * the words for the boxes come back. Nothing is posted or scheduled by this.
 */
import { supabase } from '@/services/supabase/config';
import { creditsChanged } from '@/services/creditsSignal';
import type { ComposeRequest, Composed } from '../../../api/_social/shared/compose';

export const COMPOSE_FAILED_MESSAGE = 'The post could not be written just now. Please try again.';

export async function composeSocialPost(input: ComposeRequest & { workspaceId: string }): Promise<Composed> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Please sign in again.');
  const response = await fetch('/api/social/autopilot/compose', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const answer = (await response.json().catch(() => ({}))) as Partial<Composed> & { error?: string };
  if (!response.ok) throw new Error(typeof answer.error === 'string' && answer.error ? answer.error : COMPOSE_FAILED_MESSAGE);
  // The writing was charged to the team's credits.
  creditsChanged();
  const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
  return {
    title: typeof answer.title === 'string' ? answer.title : '',
    text: typeof answer.text === 'string' ? answer.text : '',
    tags: list(answer.tags),
    hashtags: list(answer.hashtags),
    ...(answer.youtube && typeof answer.youtube === 'object' ? { youtube: { madeForKids: answer.youtube.madeForKids === true, categoryId: String(answer.youtube.categoryId ?? '22') } } : {}),
    ...(answer.x && typeof answer.x.text === 'string' ? { x: { text: answer.x.text } } : {}),
  };
}
