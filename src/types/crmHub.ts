// CRM Hub types — mirror the SQL schema in migration 144.
import type { FollowUpKind, FollowUpRepeat } from '@/lib/crmFollowUpKinds';
import type { DealLine } from '@/lib/crmQuote';
import type { StoredEmailCheck } from '../../api/_prospect/shared/emailCheck';
import type { CheckedPhone, StoredPhoneCheck } from '../../api/_prospect/shared/phone';

export type LifecycleStage =
  | 'subscriber'
  | 'lead'
  | 'marketing_qualified_lead'
  | 'sales_qualified_lead'
  | 'opportunity'
  | 'customer'
  | 'evangelist'
  | 'other';

export const LIFECYCLE_STAGES: LifecycleStage[] = [
  'subscriber',
  'lead',
  'marketing_qualified_lead',
  'sales_qualified_lead',
  'opportunity',
  'customer',
  'evangelist',
  'other',
];

export type LeadStatus =
  | 'new'
  | 'open'
  | 'in_progress'
  | 'open_deal'
  | 'unqualified'
  | 'attempted_to_contact'
  | 'connected'
  | 'bad_timing';

export const LEAD_STATUSES: LeadStatus[] = [
  'new',
  'open',
  'in_progress',
  'open_deal',
  'unqualified',
  'attempted_to_contact',
  'connected',
  'bad_timing',
];

export type DealStatus = 'open' | 'won' | 'lost';

export interface CrmDealStage {
  id: string;
  organizationId: string;
  workspaceId: string;
  name: string;
  sortOrder: number;
  probability: number;
  status: DealStatus;
  createdAt: Date;
}

export interface CrmCompany {
  id: string;
  organizationId: string;
  workspaceId: string | null;
  ownerId: string | null;
  name: string;
  website: string | null;
  industry: string | null;
  /** Prospect, Customer, Partner… (migration 183). Null: worked out from the deals. */
  type: string | null;
  phone: string | null;
  email: string | null;
  /** Street. */
  address: string | null;
  city: string | null;
  /** County, state or region (migration 183). */
  state: string | null;
  postalCode: string | null;
  country: string | null;
  linkedinUrl: string | null;
  companySize: string | null;
  annualRevenue: number | null;
  notes: string | null;
  /** Arbitrary user-defined columns captured during CSV import. */
  customFields: Record<string, string>;
  /** The last checks of the company's email and phone (migration 264), whatever address or number they were for. */
  emailCheck?: StoredEmailCheck | null;
  phoneCheck?: StoredPhoneCheck | null;
  createdAt: Date;
  updatedAt: Date;
}


export interface CrmContact {
  id: string;
  organizationId: string;
  workspaceId: string | null;
  ownerId: string | null;
  companyId: string | null;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  lifecycleStage: LifecycleStage;
  leadStatus: LeadStatus;
  source: string | null;
  notes: string | null;
  /** Free-text user-defined bucket (e.g. "VIP", "Q4 outreach", "Warm intro"). */
  category: string | null;
  /** Arbitrary user-defined columns captured during CSV import. */
  customFields: Record<string, string>;
  /**
   * A prospect of the Email page rather than a CRM lead (migration 235).
   * False for everybody until that is run.
   */
  isProspect?: boolean;
  /**
   * What the last check of a phone number found (migration 256), and which
   * number it was for. Read it through currentPhoneCheck(): a check of an
   * older number says nothing about this one. Null when never checked.
   */
  phoneCheck?: StoredPhoneCheck | null;
  /**
   * What the last check of the email found (migration 264), and which address
   * it was for. Read it through currentEmailCheck(). Null when never checked.
   */
  emailCheck?: StoredEmailCheck | null;
  lastContactedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type ClientBillingType = 'one_time' | 'monthly';

export interface CrmClientAccount {
  id: string;
  organizationId: string;
  workspaceId: string;
  contactId: string;
  projectId: string | null;
  serviceName: string;
  billingType: ClientBillingType;
  agreedAmount: number;
  openingPaid: number;
  serviceStart: string | null;
  serviceEnd: string | null;
  notes: string | null;
  /** The currency its amounts are in ("USD"). Empty: the company's own currency. */
  currency?: string | null;
  /** The day of the month a monthly fee is due (1 to 31). */
  dueDay?: number | null;
  /** The date a one-time fee is due (YYYY-MM-DD). */
  dueDate?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CrmAccountPayment {
  id: string;
  accountId: string;
  organizationId: string;
  workspaceId: string;
  paidOn: string;
  amount: number;
  notes: string | null;
  /** The month the payment pays for ("2026-09"). Null: the month of the payment date. */
  billingMonth?: string | null;
  /** How it was paid: bank transfer, card, cash, ... */
  method?: string | null;
  /** The receipt or bank reference. */
  reference?: string | null;
  /** True when the payment was recorded on an invoice and written here by the database. */
  fromInvoice?: boolean;
  createdAt: Date;
}

export interface CrmDeal {
  id: string;
  organizationId: string;
  ownerId: string | null;
  stageId: string;
  companyId: string | null;
  contactId: string | null;
  name: string;
  value: number;
  /** ISO code the value is in (migration 182). Null means the company currency. */
  currency: string | null;
  /** The lines of the deal's quote (migration 199). Empty means no quote. */
  lineItems: DealLine[];
  probability: number;
  status: DealStatus;
  expectedCloseDate: string | null;
  source: string | null;
  notes: string | null;
  sortOrder: number;
  /** Set when the deal has been handed off to project management (also
   *  serves as the workspace-scope for pipeline filtering). */
  workspaceId: string | null;
  /** Set when the deal has been handed off to a specific project. */
  projectId: string | null;
  /** When the deal was marked won or lost (migration 180). */
  closedAt: Date | null;
  /** Why the deal was lost (migration 180). */
  lostReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateCompanyInput {
  organizationId: string;
  workspaceId?: string | null;
  name: string;
  website?: string | null;
  industry?: string | null;
  type?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  linkedinUrl?: string | null;
  companySize?: string | null;
  annualRevenue?: number | null;
  notes?: string | null;
  customFields?: Record<string, string> | null;
}

export type UpdateCompanyInput = Partial<Omit<CreateCompanyInput, 'organizationId'>> & {
  /** Who looks after this company. */
  ownerId?: string | null;
};

export interface CreateContactInput {
  organizationId: string;
  workspaceId?: string | null;
  firstName: string;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  jobTitle?: string | null;
  companyId?: string | null;
  lifecycleStage?: LifecycleStage;
  leadStatus?: LeadStatus;
  source?: string | null;
  notes?: string | null;
  category?: string | null;
  customFields?: Record<string, string> | null;
  /** Add the person as a prospect of the Email page, not as a CRM lead (Find leads does). */
  isProspect?: boolean;
  /** What a check of the phone number found (Find leads), kept with the person. */
  phoneCheck?: CheckedPhone | null;
  /** The saved search of Find leads that found the person, so its results can be shown (migration 275). */
  leadSearchId?: string | null;
}

export type UpdateContactInput = Partial<Omit<CreateContactInput, 'organizationId' | 'isProspect' | 'phoneCheck' | 'leadSearchId'>> & {
  /** Who looks after this lead. */
  ownerId?: string | null;
};

export interface CreateDealInput {
  organizationId: string;
  workspaceId?: string | null;
  name: string;
  stageId: string;
  value?: number;
  /** ISO code the value is in. Leave out (or null) for the company currency. */
  currency?: string | null;
  probability?: number;
  companyId?: string | null;
  contactId?: string | null;
  expectedCloseDate?: string | null;
  source?: string | null;
  notes?: string | null;
  /** Follows the stage the deal is created in (open / won / lost). */
  status?: DealStatus;
}

export type UpdateDealInput = Partial<Omit<CreateDealInput, 'organizationId'>> & {
  /** Who looks after this deal. */
  ownerId?: string | null;
};

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export const TASK_PRIORITIES: TaskPriority[] = ['low', 'medium', 'high', 'urgent'];

export type TaskStatus = 'pending' | 'in_progress' | 'completed';
export const TASK_STATUSES: TaskStatus[] = ['pending', 'in_progress', 'completed'];

export interface CrmTask {
  id: string;
  organizationId: string;
  workspaceId: string | null;
  ownerId: string | null;
  assignedTo: string | null;
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
  projectId: string | null;
  sharedTaskId: string | null;
  title: string;
  description: string | null;
  dueDate: Date | null;
  priority: TaskPriority;
  status: TaskStatus;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** What the follow-up is: a to-do, a call, an email or a meeting. */
  kind: FollowUpKind;
  /** How often it comes back once it is done. Null = it does not repeat. */
  repeatEvery: FollowUpRepeat | null;
}

export interface CreateTaskInput {
  kind?: FollowUpKind;
  repeatEvery?: FollowUpRepeat | null;
  organizationId: string;
  workspaceId: string;
  /**
   * The delivery project the follow-up also shows up in. Null for a sales
   * follow-up on a lead or deal that has no project yet.
   */
  projectId: string | null;
  title: string;
  description?: string | null;
  dueDate?: string | null;
  priority?: TaskPriority;
  status?: TaskStatus;
  assignedTo?: string | null;
  contactId?: string | null;
  companyId?: string | null;
  dealId?: string | null;
}

export type UpdateTaskInput = Partial<Omit<CreateTaskInput, 'organizationId'>>;

export type ActivityType =
  | 'note'
  | 'call'
  | 'email'
  | 'meeting'
  | 'task_completed'
  | 'contact_created'
  | 'company_created'
  | 'deal_created'
  | 'deal_updated'
  | 'deal_stage_changed'
  | 'deal_won'
  | 'deal_lost';

export const MANUAL_ACTIVITY_TYPES: ActivityType[] = ['note', 'call', 'email', 'meeting'];

export interface CrmActivity {
  id: string;
  organizationId: string;
  workspaceId: string | null;
  userId: string | null;
  type: ActivityType;
  description: string | null;
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
  taskId: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface CreateActivityInput {
  organizationId: string;
  workspaceId?: string | null;
  type: ActivityType;
  description?: string | null;
  contactId?: string | null;
  companyId?: string | null;
  dealId?: string | null;
  taskId?: string | null;
  metadata?: Record<string, unknown>;
  /** When it happened, for something logged afterwards. Now when omitted. */
  occurredAt?: Date | null;
}

export interface CrmNote {
  id: string;
  organizationId: string;
  workspaceId: string | null;
  userId: string | null;
  body: string;
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateNoteInput {
  organizationId: string;
  workspaceId?: string | null;
  body: string;
  contactId?: string | null;
  companyId?: string | null;
  dealId?: string | null;
}

export interface CrmTag {
  id: string;
  organizationId: string;
  workspaceId: string;
  name: string;
  color: string;
  createdAt: Date;
}
