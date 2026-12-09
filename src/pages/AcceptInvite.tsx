import { publicMessage } from '@/lib/publicError';
import { checkPassword } from '@/lib/passwordRules';
import { LEAKED_PASSWORD_MESSAGE, passwordLeakCount } from '@/lib/leakedPassword';
import { weakPasswordSentence } from '@/components/auth/PasswordField';
import React, { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Loader2,
  CheckCircle,
  XCircle,
  Mail,
  Clock,
  AlertTriangle,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useOrganization } from "@/context/OrganizationContext";
import {
  getInvitationByToken,
  declineInvitation,
  acceptInvitation,
} from "@/services/supabase/invitations";
import { ProjectInvitation } from "@/types/invitation";
import { supabase } from "@/services/supabase";
import { toast } from "sonner";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { teamRoleLabel } from '@/lib/inviteRoles';

export const AcceptInvite: React.FC = () => {
  const { token } = useParams<{ token: string; }>();
  const navigate = useNavigate();
  const { user, signInGoogle, refreshUser } = useAuth();
  const { refreshOrganization } = useOrganization();

  const [invitation, setInvitation] = useState<ProjectInvitation | null>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const hasAcceptedRef = useRef(false);

  const [showSignupForm, setShowSignupForm] = useState(false);
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [signupName, setSignupName] = useState("");
  const [signingUp, setSigningUp] = useState(false);
  const [showDeclineDialog, setShowDeclineDialog] = useState(false);
  const [awaitingEmailConfirm, setAwaitingEmailConfirm] = useState(false);

  useEffect(() => {
    if (token) {
      sessionStorage.setItem("pendingInviteToken", token);
      localStorage.setItem("pendingInviteToken", token);
    }
  }, [token]);

  // ✅ True if a different account is logged in than the one invited
  const isEmailMismatch =
    !!user &&
    !!invitation &&
    user.email.toLowerCase().trim() !==
    invitation.inviteeEmail.toLowerCase().trim();

  // Redirect to dashboard when the invite is genuinely irrecoverable.
  // Clears the token only when we're certain the user shouldn't keep
  // retrying — i.e. the invite is missing, expired, declined, or already
  // accepted. We DO NOT clear the token (or redirect at all) just because
  // the lookup RPC happened to fail for an unauthenticated visitor: the
  // token has to survive the OAuth round-trip so AcceptInvite can retry
  // the lookup once the session is established.
  const redirectToDashboard = useCallback(() => {
    sessionStorage.removeItem("pendingInviteToken");
    localStorage.removeItem("pendingInviteToken");
    navigate("/dashboard", { replace: true });
  }, [navigate]);

  // ─── Load invitation ───────────────────────────────────────────────────────
  // Re-runs when `user` becomes set so the post-OAuth retry picks up the
  // authenticated fallback path inside getInvitationByToken (direct table
  // read) when the public RPC isn't deployed on this Supabase project.
  useEffect(() => {
    const loadInvitation = async () => {
      if (!token) {
        setLoading(false);
        redirectToDashboard();
        return;
      }

      let decodedToken = token;
      try {
        decodedToken = decodeURIComponent(token);
      } catch {
        decodedToken = token;
      }

      try {
        const inv = await getInvitationByToken(decodedToken);
        if (!inv) {
          setLoading(false);
          // Only redirect when we're sure the lookup is final. If the user
          // hasn't signed in yet, getInvitationByToken can return null
          // simply because the public RPC is missing on this deployment —
          // the authenticated fallback inside it would succeed once the
          // user logs in. Keep the page mounted with the sign-in CTA so
          // the post-auth reload can retry, instead of bouncing them
          // through /dashboard → /login (which strips the pending token).
          if (!user) return;
          redirectToDashboard();
          return;
        }
        if (inv.status !== "pending") {
          setLoading(false);
          redirectToDashboard();
          return;
        }
        if (new Date(inv.expiresAt) < new Date()) {
          setLoading(false);
          redirectToDashboard();
          return;
        }
        setInvitation(inv);
      } catch (err) {
        console.error("Failed to load invitation:", err);
        setLoading(false);
        // Same logic as the null branch: don't burn the token on a
        // transient lookup failure for an unauthenticated visitor.
        if (!user) return;
        redirectToDashboard();
        return;
      } finally {
        setLoading(false);
      }
    };

    loadInvitation();
  }, [token, redirectToDashboard, user]);

  // ─── Handlers ─────────────────────────────────────────────────────────────

  const handleDeclineClick = () => {
    setShowDeclineDialog(true);
  };

  const handleConfirmDecline = async () => {
    if (!invitation) return;
    setProcessing(true);
    setShowDeclineDialog(false);
    try {
      await declineInvitation(
        invitation.invitationId,
        invitation.organizationId || "",
      );
      sessionStorage.removeItem("pendingInviteToken");
    localStorage.removeItem("pendingInviteToken");
      toast.success("Invitation declined", {
        description: "You can always ask to be invited again later.",
      });
      navigate("/dashboard");
    } catch {
      setError("Failed to decline invitation");
      toast.error("Failed to decline invitation", {
        description: "Please try again or contact support.",
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    sessionStorage.setItem("pendingInviteToken", token || "");
    navigate(`/login?redirect=/accept-invite/${token}`);
  };

  const handleSignup = async () => {
    if (!signupEmail || !signupPassword || !signupName) return;

    // ✅ Block signup with wrong email
    if (
      invitation &&
      signupEmail.toLowerCase().trim() !==
      invitation.inviteeEmail.toLowerCase().trim()
    ) {
      setError(
        `Please sign up with the invited email: ${invitation.inviteeEmail}`,
      );
      return;
    }

    // The same rules as at sign-up, and the same check against leaked passwords.
    const weak = weakPasswordSentence(checkPassword(signupPassword, { email: signupEmail, name: signupName }));
    if (weak) {
      setError(weak);
      return;
    }

    setSigningUp(true);
    setError(null);
    try {
      const leaked = await passwordLeakCount(signupPassword);
      if (leaked && leaked > 0) {
        setError(LEAKED_PASSWORD_MESSAGE);
        return;
      }
      const { data, error } = await supabase.auth.signUp({
        email: signupEmail,
        password: signupPassword,
        options: { data: { display_name: signupName } },
      });
      if (error) throw error;
      if (data.user) {
        sessionStorage.setItem("pendingInviteToken", token || "");
        if (data.session && token) {
          toast.success("Account created! Accepting invitation...");
          setShowSignupForm(false);
          setSigningUp(false);
          // Stay on page — AuthContext will update, auto-accept useEffect will run
          return;
        } else {
          setAwaitingEmailConfirm(true);
          setShowSignupForm(false);
          toast.info("Check your email to confirm your account, then sign in to accept.");
        }
      }
    } catch (err) {
      const msg = publicMessage(err, "Signup failed");
      const is429 = typeof msg === "string" && (msg.includes("429") || msg.includes("rate") || msg.includes("limit"));
      setError(is429 ? "Too many attempts. Please wait a few minutes and try again." : msg);
      toast.error(is429 ? "Too many attempts. Please wait a few minutes." : msg);
    } finally {
      setSigningUp(false);
    }
  };

  const handleAccept = useCallback(async () => {
    if (!invitation || hasAcceptedRef.current) return;

    // Not logged in → trigger Google sign-in and save token for after redirect
    if (!user) {
      try {
        sessionStorage.setItem("pendingInviteToken", token || "");
        localStorage.setItem("pendingInviteToken", token || "");
        await signInGoogle();
        return;
      } catch {
        setError("Please sign in to accept the invitation");
        return;
      }
    }

    // ✅ Wrong account logged in → block with clear message
    if (isEmailMismatch) {
      setError(
        `This invitation was sent to ${invitation.inviteeEmail}. ` +
        `You are signed in as ${user.email}. ` +
        `Please sign in with the correct account.`,
      );
      return;
    }

    hasAcceptedRef.current = true;
    setProcessing(true);
    setError(null);

    try {
      const inviteOrgId = invitation.organizationId;
      if (!inviteOrgId) {
        setError("Invalid invitation: missing organization");
        hasAcceptedRef.current = false;
        return;
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        setError("Session lost. Please sign in again.");
        hasAcceptedRef.current = false;
        return;
      }

      // Make sure user_profiles has a row for this user BEFORE accepting.
      // Brand-new Google sign-ins often have no user_profiles row yet
      // (nothing in the app inserts it — createUserProfile only reads/updates,
      // and there's no DB trigger that creates it on auth.users insert). When
      // that's the case, the accept_invitation RPC's `update user_profiles
      // set organization_id = …` is a silent no-op, refreshUser() then reads
      // null, and user.organizationId stays as `local-<userId>` — which is
      // exactly the "I'm logged in but the project is invisible" symptom.
      // Upsert the row first so the link actually sticks.
      try {
        await supabase
          .from("user_profiles")
          .upsert(
            {
              id: user.userId,
              email: user.email,
              display_name: user.displayName || user.email || "User",
              photo_url: user.photoURL || "",
              organization_id: inviteOrgId,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "id" },
          );
      } catch (preLinkErr) {
        console.warn("Pre-accept profile upsert failed (non-fatal):", preLinkErr);
      }

      // ✅ userId and userEmail NOT passed — edge function reads from JWT
      await acceptInvitation(
        invitation.invitationId,
        inviteOrgId,
        user.displayName || user.email || "Unknown",
        user.photoURL || "",
      );

      // accept_invitation RPC is supposed to update user_profiles.organization_id
      // to the inviting org. Different deployments may have older versions of
      // the function, so we write the link defensively too — idempotent if
      // the RPC already did it. UPSERT (not UPDATE) so it works even when the
      // user_profiles row doesn't exist yet for this user.
      try {
        await supabase
          .from("user_profiles")
          .upsert(
            {
              id: user.userId,
              organization_id: inviteOrgId,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "id" },
          );
      } catch (linkErr) {
        console.warn("Post-accept profile link failed (non-fatal):", linkErr);
      }

      // Refresh AuthContext so OrganizationContext re-fetches the right org
      // instead of any stale one (e.g. from a prior session where auto-create
      // had silently made this user owner of a fresh tenant). Without this
      // the user lands on /project but the sidebar still shows the wrong
      // workspace until a hard reload.
      try {
        await refreshUser();
      } catch (refreshErr) {
        console.warn("Post-accept refreshUser failed (non-fatal):", refreshErr);
      }

      // Force OrganizationContext to refetch the inviting org now — refreshUser
      // changes user.organizationId which would normally trigger this via the
      // org useEffect, but in practice the navigate() below happens before that
      // effect resolves, leaving the new sidebar empty until a hard reload.
      try {
        await refreshOrganization({ silent: true });
      } catch (orgRefreshErr) {
        console.warn("Post-accept refreshOrganization failed (non-fatal):", orgRefreshErr);
      }

      setSuccess(true);
      sessionStorage.removeItem("pendingInviteToken");
      localStorage.removeItem("pendingInviteToken");
      setTimeout(() => {
        navigate(`/project/${invitation.projectId}`, { replace: true });
      }, 800);
    } catch (err) {
      hasAcceptedRef.current = false;
      setError(
        publicMessage(err, "Failed to accept invitation"),
      );
    } finally {
      setProcessing(false);
    }
  }, [invitation, user, signInGoogle, isEmailMismatch, token, navigate, refreshUser, refreshOrganization]);

  // ✅ Auto-accept ONLY when emails match and user just signed in
  useEffect(() => {
    if (
      invitation &&
      user &&
      !processing &&
      !success &&
      !error &&
      !isEmailMismatch &&
      invitation.status === "pending" &&
      !hasAcceptedRef.current
    ) {
      handleAccept();
    }
  }, [user, invitation, isEmailMismatch]);

  // ─── Render: Loading ───────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Card className="w-full max-w-md rounded-xl">
          <CardContent className="py-12 text-center">
            <Loader2 className="h-5 w-5 mx-auto animate-spin text-muted-foreground" />
            <p className="mt-3 text-sm text-muted-foreground">Loading invitation...</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Lookup-pending fallback: invitation couldn't be loaded for an
  // unauthenticated visitor (typically because the public
  // get_invitation_by_token RPC isn't deployed on this Supabase project,
  // and the authenticated fallback can't run yet). Show a sign-in CTA
  // instead of a blank page so the user can authenticate; the post-OAuth
  // reload will retry the lookup with a session and find the invitation
  // through the table fallback.
  if (!loading && !invitation && !user && !error) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <Card className="w-full max-w-md rounded-xl">
          <CardHeader className="text-center">
            <Mail className="h-5 w-5 mx-auto mb-3 text-muted-foreground" />
            <CardTitle className="text-xl">Sign in to view your invitation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground text-center">
              We couldn't load this invitation without a session. Sign in
              with the email it was sent to and we'll finish accepting it
              for you.
            </p>
            <Button
              size="lg" className="w-full"
              onClick={async () => {
                try {
                  sessionStorage.setItem("pendingInviteToken", token || "");
                  localStorage.setItem("pendingInviteToken", token || "");
                  await signInGoogle();
                } catch {
                  setError("Sign-in failed. Please try again.");
                }
              }}
            >
              Sign in with Google
            </Button>
            <Button
              variant="outline"
              size="lg" className="w-full"
              onClick={() => navigate(`/login?redirect=/accept-invite/${token}`)}
            >
              Sign in with email
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ─── Render: Invalid invitation ────────────────────────────────────────────
  if (error && !invitation) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <Card className="w-full max-w-md rounded-xl">
          <CardContent className="py-12 text-center">
            <XCircle className="h-5 w-5 mx-auto text-destructive" />
            <h2 className="mt-4 text-xl font-semibold text-foreground">
              Invalid Invitation
            </h2>
            <p className="mt-2 text-muted-foreground">{error}</p>
            <Button
              className="mt-6"
              variant="outline"
              onClick={() => navigate("/dashboard")}
            >
              Go to Dashboard
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ─── Render: Success ───────────────────────────────────────────────────────
  if (success) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <Card className="w-full max-w-md rounded-xl">
          <CardContent className="py-12 text-center">
            <CheckCircle className="h-5 w-5 mx-auto text-success" />
            <h2 className="mt-4 text-xl font-semibold text-foreground">
              Welcome to the team!
            </h2>
            <p className="mt-2 text-muted-foreground">
              You've joined <strong>{invitation?.projectName}</strong>.
              Redirecting...
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ─── Render: Main ──────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-md rounded-xl">
        <CardHeader className="text-center">
          <Mail className="h-5 w-5 mx-auto mb-3 text-muted-foreground" />
          <CardTitle className="text-xl">Project Invitation</CardTitle>
        </CardHeader>

        <CardContent className="space-y-6">
          {invitation && (
            <>
              {/* Invitation summary */}
              <div className="text-center">
                <p className="text-muted-foreground">
                  <span className="font-semibold text-foreground">
                    {invitation.inviterName}
                  </span>{" "}
                  has invited you to join
                </p>
                <p className="text-2xl font-semibold text-foreground mt-2">
                  {invitation.projectName}
                </p>
              </div>

              {/* Details card */}
              <div className="bg-surface-2 border border-border rounded-lg p-4 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Invited email:</span>
                  <span className="font-medium text-foreground">
                    {invitation.inviteeEmail}
                  </span>
                </div>
                {invitation.orgRole && (
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="text-muted-foreground">Role in the team:</span>
                    <span className="text-right font-medium text-foreground">
                      {teamRoleLabel(invitation.orgRole)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{invitation.orgRole ? 'Role in the project:' : 'Your role:'}</span>
                  <span className="font-medium capitalize text-foreground">
                    {invitation.role}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Invited by:</span>
                  <span className="font-medium text-foreground">{invitation.inviterEmail}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Expires:
                  </span>
                  <span className="font-medium text-foreground">
                    {new Date(invitation.expiresAt).toLocaleDateString()}
                  </span>
                </div>
              </div>

              {/* ✅ Wrong account warning */}
              {isEmailMismatch && (
                <Alert className="bg-warning-soft border-warning/30 text-warning-soft-foreground">
                  <AlertTriangle className="h-5 w-5 text-warning-soft-foreground" />
                  <AlertTitle>Wrong account</AlertTitle>
                  <AlertDescription className="text-warning-soft-foreground">
                    This invite was sent to{" "}
                    <strong>{invitation.inviteeEmail}</strong>, but you're
                    signed in as <strong>{user?.email}</strong>.
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3 border-warning text-warning-soft-foreground hover:bg-warning-soft dark:bg-transparent"
                      onClick={handleSignOut}
                    >
                      Switch to correct account
                    </Button>
                  </AlertDescription>
                </Alert>
              )}

              {/* General error */}
              {error && !isEmailMismatch && (
                <Alert variant="destructive">
                  <XCircle className="h-4 w-4" />
                  <AlertTitle>Error</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              {/* Awaiting email confirmation */}
              {awaitingEmailConfirm ? (
                <Alert className="bg-info-soft border-info/30 text-info-soft-foreground">
                  <Mail className="h-5 w-5 text-info" />
                  <AlertTitle>Confirm your email</AlertTitle>
                  <AlertDescription>
                    We sent a confirmation link to <strong>{signupEmail}</strong>.
                    Click the link in that email, then sign in below to accept this invitation.
                  </AlertDescription>
                  <Button
                    className="mt-3"
                    onClick={() => {
                      setAwaitingEmailConfirm(false);
                      navigate(`/login?redirect=/accept-invite/${token}`);
                    }}
                  >
                    Sign in
                  </Button>
                </Alert>
              ) : !user ? (
                <>
                  {showSignupForm ? (
                    <div className="space-y-3">
                      <Input
                        placeholder="Your name"
                        value={signupName}
                        onChange={(e) => setSignupName(e.target.value)}
                      />
                      <Input
                        type="email"
                        placeholder="Email address"
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        className={
                          signupEmail &&
                            signupEmail.toLowerCase() !==
                            invitation.inviteeEmail.toLowerCase()
                            ? "border-destructive"
                            : ""
                        }
                      />
                      {signupEmail &&
                        signupEmail.toLowerCase() !==
                        invitation.inviteeEmail.toLowerCase() && (
                          <p className="text-xs text-destructive">
                            ⚠️ Use the invited email: {invitation.inviteeEmail}
                          </p>
                        )}
                      <Input
                        type="password"
                        placeholder="Create password"
                        value={signupPassword}
                        onChange={(e) => setSignupPassword(e.target.value)}
                      />
                      <Button
                        size="lg" className="w-full"
                        onClick={handleSignup}
                        disabled={
                          signingUp ||
                          !signupEmail ||
                          !signupPassword ||
                          !signupName
                        }
                      >
                        {signingUp && (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        )}
                        Create Account & Accept
                      </Button>
                      <Button
                        variant="ghost"
                        size="lg" className="w-full"
                        onClick={() => setShowSignupForm(false)}
                      >
                        Already have an account? Sign in with Google
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex gap-3">
                        <Button
                          variant="outline"
                          size="lg" className="flex-1"
                          onClick={handleDeclineClick}
                          disabled={processing}
                        >
                          Decline
                        </Button>
                        <Button
                          size="lg" className="flex-1"
                          onClick={handleAccept}
                          disabled={processing}
                        >
                          Sign In with Google
                        </Button>
                      </div>
                      <Button
                        variant="outline"
                        size="lg" className="w-full"
                        onClick={() => {
                          setSignupEmail(invitation.inviteeEmail); // ✅ Pre-fill correct email
                          setShowSignupForm(true);
                        }}
                      >
                        New here? Create account with email
                      </Button>
                      <Button
                        variant="ghost"
                        size="lg" className="w-full"
                        onClick={() => navigate(`/login?redirect=/accept-invite/${token}`)}
                      >
                        Already have account? Sign in with email
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                // ✅ Logged in — Accept disabled if wrong account
                <div className="space-y-2">
                  <div className="flex gap-3">
                    <Button
                      variant="outline"
                      size="lg" className="flex-1"
                      onClick={handleDeclineClick}
                      disabled={processing}
                    >
                      Decline
                    </Button>
                    <Button
                      size="lg" className="flex-1"
                      onClick={handleAccept}
                      disabled={processing || isEmailMismatch}
                      title={
                        isEmailMismatch
                          ? "Sign in with the invited email first"
                          : ""
                      }
                    >
                      {processing ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Processing...
                        </>
                      ) : (
                        "Accept Invitation"
                      )}
                    </Button>
                  </div>
                  {processing && (
                    <p className="text-xs text-muted-foreground text-center">
                      Sharing in progress. This can take a few seconds.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Decline Confirmation Dialog */}
      <AlertDialog open={showDeclineDialog} onOpenChange={setShowDeclineDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Decline Invitation?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to decline the invitation to join{" "}
              <strong>{invitation?.projectName}</strong>? You can always ask to be invited again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmDecline} className="bg-destructive hover:bg-destructive/90">
              Decline
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default AcceptInvite;
