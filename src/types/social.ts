import type { PostMedia } from '../../api/_social/shared/platforms';
import type { PostIdea } from '../../api/_social/shared/autopilot';

export type SocialProvider = 'linkedin' | 'facebook' | 'instagram' | 'x' | 'youtube' | 'tiktok' | 'other';
export type SocialContentStatus = 'draft' | 'in_review' | 'approved' | 'scheduled' | 'publishing' | 'published' | 'failed';

export interface SocialAccount {
  id: string; organizationId: string; workspaceId: string; provider: SocialProvider;
  displayName: string; externalAccountId: string | null; status: 'disconnected' | 'connected' | 'error';
  lastError: string | null; createdAt: Date;
  /** How the last read of its posts and numbers went. 'permission': it must be connected again before they can be read. */
  feedState?: '' | 'ok' | 'permission' | 'failed';
}
export interface SocialCampaign {
  id: string; organizationId: string; workspaceId: string; name: string; objective: string | null;
  crmContactId: string | null; crmCompanyId: string | null; projectId: string | null; taskId: string | null;
  status: 'draft' | 'active' | 'paused' | 'finished'; createdAt: Date;
}
export interface SocialContent {
  id: string; organizationId: string; workspaceId: string; campaignId: string | null;
  accountId: string | null; crmContactId: string | null; crmCompanyId: string | null;
  projectId: string | null; taskId: string | null; title: string; body: string;
  status: SocialContentStatus; scheduledAt: Date | null; publishedAt: Date | null;
  lastError: string | null; createdAt: Date;
  /** The posts made by one press in the composer share this. Null on a post made before the composer. */
  postGroupId: string | null;
  /** The picture or video of the post, uploaded once. */
  media: PostMedia | null;
  /** What this post's platform needs (a YouTube title, who can see a TikTok, ...). */
  options: Record<string, unknown>;
  /** Once posted: where the post is (its address, when the platform gave one). */
  externalPostId: string | null;
  /** Who made the post. Not set on a post made before the autopilot: a person made it. */
  origin?: 'person' | 'autopilot';
  /** Why the autopilot made it, and what it tries out. */
  idea?: PostIdea | null;
}
export interface SocialMetric {
  contentId: string; impressions: number; reach: number; clicks: number;
  reactions: number; comments: number; shares: number;
}
