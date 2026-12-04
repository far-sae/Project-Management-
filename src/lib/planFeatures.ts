import type { SubscriptionTier } from '@/types';

/**
 * What each plan opens. This decides what the page shows; what a team may
 * really have (seats, projects, mailboxes, credits) is held by the database.
 */
export type AppFeature =
  | "unlimited_projects"
  | "unlimited_tasks"
  | "file_attachments"
  | "team_collaboration"
  | "advanced_analytics"
  | "timeline_overview"
  | "contracts"
  | "ai_assistant"
  | "reports"
  | "crm"
  | "email_campaigns"
  | "api_access"
  | "custom_integrations";

export type PlanTier = SubscriptionTier | "trial" | "starter";

// Trial = everything Advanced has, for 14 days. Starter = free for ever, the basics only.
// Basic = projects, AI, reports and email campaigns. Advanced and Premium = the CRM, calls
// and social media as well, with the timeline, contracts and analytics.
const FEATURE_TIERS: Record<AppFeature, PlanTier[]> = {
  unlimited_projects: ["trial", "basic", "advanced", "premium"],
  unlimited_tasks: ["trial", "basic", "advanced", "premium"],
  file_attachments: ["trial", "basic", "advanced", "premium"],
  ai_assistant: ["trial", "basic", "advanced", "premium"],
  reports: ["trial", "basic", "advanced", "premium"],
  team_collaboration: ["trial", "basic", "advanced", "premium"],
  advanced_analytics: ["trial", "advanced", "premium"],
  timeline_overview: ["trial", "advanced", "premium"],
  contracts: ["trial", "advanced", "premium"],
  crm: ["trial", "advanced", "premium"],
  email_campaigns: ["trial", "basic", "advanced", "premium"],
  api_access: ["premium"],
  custom_integrations: ["premium"],
};

/** Whether a plan opens a feature. Nobody's plan (null) opens nothing. */
export function hasPlanFeature(feature: AppFeature, tier: PlanTier | null): boolean {
  return tier !== null && FEATURE_TIERS[feature].includes(tier);
}
