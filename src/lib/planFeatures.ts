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

/** Every feature there is. */
export const ALL_FEATURES: readonly AppFeature[] = [
  "unlimited_projects",
  "unlimited_tasks",
  "file_attachments",
  "team_collaboration",
  "advanced_analytics",
  "timeline_overview",
  "contracts",
  "ai_assistant",
  "reports",
  "crm",
  "email_campaigns",
  "api_access",
  "custom_integrations",
];

/**
 * Every plan opens every feature, the free one too: project management, CRM
 * and sales, calls, email marketing, social media, HR and payroll, and the AI
 * assistant (the plan cards say so: EVERY_FEATURE in types/subscription.ts).
 * Plans differ only in how many people and projects they hold (Starter 3,
 * Basic 10, Advanced and Premium no limit; the database keeps those, 230 and
 * 246), and in the credits they give each month. What is used is paid for
 * with credits.
 */
const PLAN_TIERS: readonly PlanTier[] = ["starter", "trial", "basic", "advanced", "premium"];

/** Whether a plan opens a feature. Nobody's plan (null) opens nothing. */
export function hasPlanFeature(feature: AppFeature, tier: PlanTier | null): boolean {
  return tier !== null && PLAN_TIERS.includes(tier) && ALL_FEATURES.includes(feature);
}
