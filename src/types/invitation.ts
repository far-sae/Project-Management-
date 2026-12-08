export interface ProjectInvitation {
  invitationId: string;
  projectId: string;
  organizationId: string;  // Multi-tenancy: link to organization
  projectName: string;
  inviterUserId: string;
  inviterName: string;
  inviterEmail: string;
  inviteeEmail: string;
  role: 'admin' | 'member' | 'viewer';
  /** The role in the whole team (database file 260); missing on older invitations. */
  orgRole?: 'admin' | 'member' | 'viewer';
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';
  token: string;
  createdAt: Date;
  expiresAt: Date;
  acceptedAt: Date | null;
}

export interface CreateInvitationInput {
  projectId: string;
  inviteeEmail: string;
  /** The role in this project. */
  role: 'admin' | 'member' | 'viewer';
  /** The role in the whole team. Only the owner may give 'admin'; the database holds that too. */
  orgRole?: 'admin' | 'member' | 'viewer';
}
