import type { ReminderBase, ReminderContext } from "./core.js";

/**
 * What several CRM reminders share: a lead as a reminder needs it, the pages
 * a notice opens, and who is told about a lead.
 */

export type LeadInfo = {
  id: string;
  /** "Elena Rossi"; "" when the lead has no name. */
  name: string;
  email: string;
  ownerId: string | null;
  organizationId: string;
  workspaceId: string | null;
  /** A prospect of the Email page, not a lead of the CRM (migration 235). */
  isProspect: boolean;
  created: string;
};

export interface CrmReads {
  /** These leads, in any order. One that is gone is simply absent. */
  leads(ids: string[]): Promise<LeadInfo[]>;
  /** The organisation's owner, or null. */
  orgOwner(organizationId: string): Promise<string | null>;
}

export const FOLLOW_UPS_PAGE = "/crm/tasks";
/** The page of one follow-up. The database reads the workspace of a notice from this form too (migration 270). */
export const followUpLink = (id: string): string => `${FOLLOW_UPS_PAGE}?follow-up=${id}`;
export const leadLink = (id: string): string => `/crm/contacts/${id}`;
export const dealLink = (id: string): string => `/crm/deals/${id}`;
export const DEALS_PAGE = "/crm/deals";
export const LEADS_PAGE = "/crm/contacts";
/** Where the answers to campaigns and sequences are read. */
export const EMAIL_INBOX_PAGE = "/email?tab=inbox";

/**
 * Who is told about a lead: its owner, else the organisation's owner. Only
 * somebody who opens that workspace's CRM; null when neither does.
 */
export async function leadRecipient(
  ctx: ReminderContext<ReminderBase & CrmReads>,
  lead: { ownerId: string | null } | null | undefined,
  organizationId: string,
  workspaceId: string | null,
): Promise<string | null> {
  const owner = lead?.ownerId ?? null;
  if (owner && (await ctx.canOpenCrm(owner, organizationId, workspaceId))) return owner;
  const orgOwner = await ctx.store.orgOwner(organizationId);
  if (orgOwner && (await ctx.canOpenCrm(orgOwner, organizationId, workspaceId))) return orgOwner;
  return null;
}

/** The name of a workspace the person opens, or "". */
export async function workspaceName(ctx: ReminderContext, userId: string, workspaceId: string | null | undefined): Promise<string> {
  if (!workspaceId) return "";
  return (await ctx.reach(userId)).workspaces.find((w) => w.workspaceId === workspaceId)?.name ?? "";
}
