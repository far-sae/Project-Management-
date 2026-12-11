export type OrganizationStatus = "active" | "suspended" | "pending";

// Update this to match subscription tiers
export type OrganizationTier = "starter" | "basic" | "advanced" | "premium";

export interface OrganizationSubscription {
  tier: OrganizationTier; // Use the updated type
  seats: number;
  startDate: Date;
  endDate: Date | null;
  status: "active" | "trial" | "expired" | "cancelled";
  trialEndDate?: Date;
  paymentMethod?: string;
  autoRenew: boolean;
}

export interface OrganizationSettings {
  timezone: string;
  currency: string;
  locale: string;
  /** The day the pay (tax) year starts on, as month-day ("04-06"). Not set: the day the organisation's country counts from. */
  payrollYearStart?: string;
  /** The company name printed on payslips. Not set: the name of the organisation. */
  payrollCompanyName?: string;
  /**
   * The company time zone (an IANA name such as "Europe/London"), saved by
   * the owner in HR settings. Days for attendance, time tracking, payroll and
   * leave start and end in it. Not set: the browser's own zone is used.
   */
  companyTimeZone?: string;
  branding: {
    logoUrl?: string;
    primaryColor?: string;
    secondaryColor?: string;
  };
  features: {
    aiEnabled: boolean;
    fileUploadsEnabled: boolean;
    advancedAnalytics: boolean;
  };
}

export interface OrganizationMember {
  userId: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: "owner" | "admin" | "member" | "viewer";
  joinedAt: Date;
  status: "active" | "invited" | "removed";
  addedAt?: Date | string;
}

export interface OrganizationMetrics {
  totalProjects: number;
  totalTasks: number;
  totalMembers: number;
  totalFiles: number;
  storageUsed: number;
  activeUsers: number;
}

export interface Organization {
  organizationId: string;
  name: string;
  slug: string;
  description: string;
  logoUrl?: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  createdAt: Date;
  updatedAt: Date;
  status: OrganizationStatus;
  subscription: OrganizationSubscription;
  settings: OrganizationSettings;
  members: OrganizationMember[];
  metrics: OrganizationMetrics;
  country?: string;
}

export interface CreateOrganizationInput {
  name: string;
  description?: string;
  country?: string;
  timezone?: string;
  currency?: string;
  logoFile?: File;
  ownerId: string;
  ownerEmail: string;
  ownerDisplayName: string;
  ownerPhotoURL?: string;
  subscriptionTier?: OrganizationTier; // Add this
  trialEndsAt?: Date | null; // Add this
}

export interface UpdateOrganizationInput {
  name?: string;
  description?: string;
  logoFile?: File;
  settings?: Partial<OrganizationSettings>;
  members?: OrganizationMember[];
  subscription?: Partial<OrganizationSubscription>; // Add this
  /** ISO-3166 alpha-2 country code (e.g. "GB"). Drives default currency. */
  country?: string;
}
