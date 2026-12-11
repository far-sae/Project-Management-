import { PLAN_CHANGE_FAILED, endPlanNow, setAutoRenew } from "@/services/billing";
import { checkPassword } from '@/lib/passwordRules';
import { LEAKED_PASSWORD_MESSAGE, passwordLeakCount } from '@/lib/leakedPassword';
import { weakPasswordSentence } from '@/components/auth/PasswordField';
import { CreditsCard } from "@/components/credits/CreditsCard";
import { CreditsUsage } from "@/components/credits/CreditsUsage";
import { publicMessage } from '@/lib/publicError';
import React, { useState, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { useSubscription } from "@/context/SubscriptionContext";
import { canOpenPlan, canSeeCreditUse } from "@/lib/adminPowers";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AppHeader } from "@/components/layout/AppHeader";
import { PageHeader } from "@/components/common/PageHeader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePartOpen } from '@/hooks/usePartOpen';
import { partForTab } from '@/lib/memberAccess';
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  updateUserProfile,
  changePassword,
} from "@/services/supabase/auth";
import { supabase } from "@/services/supabase/config";
import { SUPPORT_EMAIL } from "@/lib/support-email";
import { uploadAvatar } from "@/services/supabase/storage";
import {
  User,
  Bell,
  Shield,
  CreditCard,
  Save,
  Camera,
  Loader2,
  Palette,
  Activity,
  Plug,
  LifeBuoy,
} from "lucide-react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TIMEZONES } from "@/lib/timezones";
import { AppearanceSettings } from "@/components/settings/AppearanceSettings";
import { CapacitySettings } from "@/components/settings/CapacitySettings";
import { AuditLogSettingsTab } from "@/components/settings/AuditLogSettingsTab";
import { MfaSettingsTab } from "@/components/settings/MfaSettingsTab";
import { PasskeysCard } from "@/components/settings/PasskeysCard";
import { ConnectorsTab } from "@/components/settings/connectors/ConnectorsTab";
import { SupportTab } from "@/components/settings/SupportTab";
import { OrganizationSettings } from "@/components/organization/OrganizationSettings";
import { useOrganization } from "@/context/OrganizationContext";
import { Building2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type UserNotificationPreferences,
  normalizeNotificationPreferences,
  invalidateNotificationPreferencesCache,
} from "@/lib/notificationPreferences";
import { REMINDER_PREF_KEYS, REMINDER_PREFS } from "../../api/_reminders/shared/types";

const NOTIFICATIONS_KEY = "user_notification_prefs";

export const Settings: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // The tabs the owner closed for this person (Team page, "Pages") are not shown, nor opened by their address.
  const partOpen = usePartOpen();
  // "Credits used" (an Org admin's view of the credits) follows the switch of the Subscription tab.
  const tabOpen = (tab: string) => partOpen(partForTab('settings', tab === 'credits-used' ? 'subscription' : tab));
  const SETTINGS_TABS = ['profile', 'appearance', 'notifications', 'security', 'subscription', 'credits-used', 'capacity', 'organization', 'audit-log', 'mfa', 'connectors', 'support'];
  const asked = searchParams.get('tab') || 'profile';
  const initialTab = tabOpen(asked) ? asked : SETTINGS_TABS.find(tabOpen) ?? asked;
  const noTabOpen = !SETTINGS_TABS.some(tabOpen);
  const { user, refreshUser } = useAuth();
  const {
    subscription,
    trialInfo,
    refreshSubscription,
    loading: subscriptionLoading,
    pricing,
  } = useSubscription();
  // Organization tab is owner/admin-only — regular members don't see workspace
  // settings like country, currency, branding, or feature toggles.
  const { canManageSettings, organization, isOwner } = useOrganization();
  /** The Subscription page is the owner's alone. */
  const ownsPlan = canOpenPlan({ isOwner: Boolean(isOwner) });
  /** An Org admin reads where the credits of their workspace went: a page of its own, with nothing to buy on it. */
  const seesCreditUse = !ownsPlan && canSeeCreditUse({ isAdmin: Boolean(canManageSettings) });

  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelNowLoading, setCancelNowLoading] = useState(false);
  const [displayName, setDisplayName] = useState(user?.displayName || "");
  const [timezone, setTimezone] = useState(user?.timezone || "UTC");
  const [email] = useState(user?.email || "");
  const [profileLoading, setProfileLoading] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const photoInputRef = useRef<HTMLInputElement>(null);

  const subscriptionFetchedRef = useRef(false);

  const [notifications, setNotifications] = useState<UserNotificationPreferences>({
    ...DEFAULT_NOTIFICATION_PREFERENCES,
  });
  /** "saving" while syncing to Supabase, "saved" briefly after a successful sync, then idle. */
  const [notifSaveState, setNotifSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const notifSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notifSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notifPendingPrefsRef = useRef<UserNotificationPreferences | null>(null);
  /** Used in unmount flush so prefs sync runs with the latest user id. */
  const notifUserIdRef = useRef<string | undefined>(user?.userId);
  /** Avoid overlapping Supabase writes from cleanup + deferred timer firing. */
  const notifSyncInFlightRef = useRef(false);

  useEffect(() => {
    setDisplayName(user?.displayName || "");
    setTimezone(user?.timezone || "UTC");
  }, [user?.displayName]);

  useEffect(() => {
    notifUserIdRef.current = user?.userId;
  }, [user?.userId]);

  useEffect(() => {
    return () => {
      if (notifSyncTimerRef.current) {
        clearTimeout(notifSyncTimerRef.current);
        notifSyncTimerRef.current = null;
      }
      if (notifSavedTimerRef.current) {
        clearTimeout(notifSavedTimerRef.current);
        notifSavedTimerRef.current = null;
      }

      const prefs = notifPendingPrefsRef.current;
      const uid = notifUserIdRef.current;
      if (!prefs || !uid || notifSyncInFlightRef.current) return;

      notifSyncInFlightRef.current = true;
      void (async () => {
        try {
          const { error } = await supabase
            .from("user_profiles")
            .update({
              notification_preferences: prefs as unknown as Record<string, boolean>,
            })
            .eq("id", uid);
          if (!error) {
            invalidateNotificationPreferencesCache(uid);
          }
        } finally {
          notifSyncInFlightRef.current = false;
        }
      })();
    };
  }, []);

  /** Load from Supabase (so other users’ actions respect your settings); fall back to localStorage migration. */
  useEffect(() => {
    if (!user?.userId) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from("user_profiles")
        .select("notification_preferences")
        .eq("id", user.userId)
        .maybeSingle();
      if (cancelled) return;
      if (error) {
        console.warn("Failed to load notification preferences:", error.message);
        try {
          const stored = localStorage.getItem(NOTIFICATIONS_KEY);
          if (stored) {
            setNotifications(
              normalizeNotificationPreferences(JSON.parse(stored) as unknown),
            );
          }
        } catch {
          /* ignore */
        }
        return;
      }
      if (data?.notification_preferences != null) {
        setNotifications(
          normalizeNotificationPreferences(data.notification_preferences),
        );
        return;
      }
      try {
        const stored = localStorage.getItem(NOTIFICATIONS_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as unknown;
          const norm = normalizeNotificationPreferences(parsed);
          setNotifications(norm);
          await supabase
            .from("user_profiles")
            .update({ notification_preferences: norm as Record<string, boolean> })
            .eq("id", user.userId);
          invalidateNotificationPreferencesCache(user.userId);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.userId]);

  useEffect(() => {
    if (!subscriptionFetchedRef.current && user?.userId) {
      subscriptionFetchedRef.current = true;
      refreshSubscription();
    }
  }, [user?.userId]);

  // Show loading state
  if (subscriptionLoading && !subscription) {
    return (
      <main className="flex-1 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto mb-3" />
          <p className="text-muted-foreground">Loading settings...</p>
        </div>
      </main>
    );
  }

  // ── Profile ───────────────────────────────────────────────
  const handleSaveProfile = async () => {
    if (!user?.userId) return;
    setProfileLoading(true);
    const toastId = toast.loading("Saving profile...");
    try {
      await updateUserProfile(user.userId, { displayName, timezone });
      await refreshUser();
      toast.success("Profile updated successfully", { id: toastId });
    } catch (err) {
      toast.error(
        publicMessage(err, "Failed to update profile"),
        { id: toastId },
      );
    } finally {
      setProfileLoading(false);
    }
  };

  // ── Photo ─────────────────────────────────────────────────
  const handleChangePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user?.userId) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file");
      return;
    }
    setPhotoLoading(true);
    const toastId = toast.loading("Uploading photo...");
    try {
      await uploadAvatar(file, user.userId);
      await refreshUser();
      toast.success("Photo updated", { id: toastId });
    } catch (err) {
      toast.error(
        publicMessage(err, "Failed to update photo"),
        { id: toastId },
      );
    } finally {
      setPhotoLoading(false);
      e.target.value = "";
    }
  };

  // ── Notifications ─────────────────────────────────────────
  /**
   * Optimistic toggle: flip the UI immediately, persist to localStorage right away (so other
   * tabs pick it up even if Supabase is slow), and debounce the Supabase sync so a flurry of
   * clicks compresses into a single network call. Only surface a toast on error.
   */
  const handleNotificationChange = (key: string, checked: boolean) => {
    setNotifications((prev) => {
      const next: UserNotificationPreferences = { ...prev, [key]: checked };
      try {
        localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      notifPendingPrefsRef.current = next;
      return next;
    });

    if (!user?.userId) {
      // Local-only: show "saved" briefly without spamming a toast.
      setNotifSaveState('saved');
      if (notifSavedTimerRef.current) clearTimeout(notifSavedTimerRef.current);
      notifSavedTimerRef.current = setTimeout(() => setNotifSaveState('idle'), 1200);
      return;
    }

    setNotifSaveState('saving');
    if (notifSyncTimerRef.current) clearTimeout(notifSyncTimerRef.current);
    notifSyncTimerRef.current = setTimeout(async () => {
      const prefsToSave = notifPendingPrefsRef.current;
      if (!prefsToSave || !user?.userId) return;
      const { error } = await supabase
        .from("user_profiles")
        .update({
          notification_preferences: prefsToSave as unknown as Record<string, boolean>,
        })
        .eq("id", user.userId);
      if (error) {
        toast.error(
          publicMessage(error, "Could not sync preferences to your account. Please try again."),
        );
        setNotifSaveState('idle');
        return;
      }
      invalidateNotificationPreferencesCache(user.userId);
      setNotifSaveState('saved');
      if (notifSavedTimerRef.current) clearTimeout(notifSavedTimerRef.current);
      notifSavedTimerRef.current = setTimeout(() => setNotifSaveState('idle'), 1500);
    }, 350);
  };

  /** Toggle the entire group on or off in one click. */
  const handleNotificationsBulk = (checked: boolean) => {
    const next: UserNotificationPreferences = {
      email: checked,
      push: checked,
      taskAssigned: checked,
      taskCompleted: checked,
      projectUpdates: checked,
      projectChatMessage: checked,
      crmReminders: checked,
      hrReminders: checked,
      moneyAlerts: checked,
      socialAlerts: checked,
      dailySummary: checked,
    };
    setNotifications(next);
    try {
      localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    notifPendingPrefsRef.current = next;
    if (!user?.userId) {
      setNotifSaveState('saved');
      if (notifSavedTimerRef.current) clearTimeout(notifSavedTimerRef.current);
      notifSavedTimerRef.current = setTimeout(() => setNotifSaveState('idle'), 1200);
      return;
    }
    setNotifSaveState('saving');
    if (notifSyncTimerRef.current) clearTimeout(notifSyncTimerRef.current);
    notifSyncTimerRef.current = setTimeout(async () => {
      const prefsToSave = notifPendingPrefsRef.current;
      if (!prefsToSave || !user?.userId) return;
      const { error } = await supabase
        .from("user_profiles")
        .update({
          notification_preferences: prefsToSave as unknown as Record<string, boolean>,
        })
        .eq("id", user.userId);
      if (error) {
        toast.error(publicMessage(error, "Could not sync preferences. Please try again."));
        setNotifSaveState('idle');
        return;
      }
      invalidateNotificationPreferencesCache(user.userId);
      setNotifSaveState('saved');
      if (notifSavedTimerRef.current) clearTimeout(notifSavedTimerRef.current);
      notifSavedTimerRef.current = setTimeout(() => setNotifSaveState('idle'), 1500);
    }, 250);
  };

  // ── Password ──────────────────────────────────────────────
  const handleUpdatePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.error("Please fill in all fields");
      return;
    }
    if (user?.provider === "google") {
      toast.error("Not available for Google sign-in accounts");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Passwords do not match");
      return;
    }
    // The same rules as at sign-up, against this person's own name and address.
    const weak = weakPasswordSentence(checkPassword(newPassword, { email: user?.email ?? "", name: user?.displayName ?? "" }));
    if (weak) {
      toast.error(weak);
      return;
    }
    setPasswordLoading(true);
    const toastId = toast.loading("Updating password...");
    try {
      const leaked = await passwordLeakCount(newPassword);
      if (leaked && leaked > 0) {
        toast.error(LEAKED_PASSWORD_MESSAGE, { id: toastId });
        return;
      }
      await changePassword(newPassword, currentPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Password updated. Your other devices were logged out.", { id: toastId });
    } catch (err) {
      toast.error(
        publicMessage(err, "Failed to update password"),
        { id: toastId },
      );
    } finally {
      setPasswordLoading(false);
    }
  };

  // ── Delete Account ────────────────────────────────────────
  const handleDeleteAccount = () => {
    toast(`To delete your account, email ${SUPPORT_EMAIL}`, {
      icon: "📧",
      duration: 6000,
    });
  };

  // ── Auto-renew: switched at the payment provider, so a plan that is switched off is really not renewed ──
  const handleCancelAtPeriodEnd = async (checked: boolean) => {
    if (!user?.userId) return;

    setCancelLoading(true);
    const toastId = toast.loading(
      checked ? "Turning off auto-renew..." : "Turning on auto-renew...",
    );

    try {
      await setAutoRenew(!checked);
      await refreshSubscription();
      toast.success(
        checked ? "Auto-renew turned off" : "Auto-renew turned on",
        { id: toastId },
      );
    } catch (error) {
      toast.error(publicMessage(error, PLAN_CHANGE_FAILED), { id: toastId });
    } finally {
      setCancelLoading(false);
    }
  };

  // ── End the plan now (with the extra seats bought for it) ──
  const handleCancelNow = async () => {
    if (!user?.userId) return;
    if (!window.confirm("End your subscription now? You’ll lose access to paid features immediately. You can re-subscribe anytime from Pricing.")) return;

    setCancelNowLoading(true);
    const toastId = toast.loading("Cancelling subscription...");

    try {
      await endPlanNow();
      await refreshSubscription();
      toast.success("Subscription cancelled. You’re now on Starter.", { id: toastId });
    } catch (err) {
      toast.error(publicMessage(err, PLAN_CHANGE_FAILED), { id: toastId });
    } finally {
      setCancelNowLoading(false);
    }
  };

  return (
    <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <AppHeader left={<span className="text-sm font-semibold">Settings</span>} />
        <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
        <PageHeader title="Settings" description="Manage your account and preferences" />

        <Tabs
          // The Subscription tab is the owner's: an Org admin who asks for it lands on "Credits used".
          defaultValue={initialTab === 'subscription' && !ownsPlan ? (seesCreditUse ? 'credits-used' : SETTINGS_TABS.find((t) => t !== 'subscription' && t !== 'credits-used' && tabOpen(t)) ?? initialTab) : initialTab === 'credits-used' && !seesCreditUse ? (ownsPlan ? 'subscription' : 'profile') : initialTab}
          onValueChange={(v) => {
            const next = new URLSearchParams(searchParams);
            next.set('tab', v);
            setSearchParams(next, { replace: true });
          }}
          className="md:grid md:grid-cols-[220px_minmax(0,1fr)] md:gap-6 space-y-4 md:space-y-0"
        >
          {/* Desktop: vertical left rail with grouped sections.
              Mobile: horizontal scrolling pill-bar at the top (no sections,
              just a flat scrolling list to keep it compact). */}
          <div className="md:sticky md:top-6 md:self-start">
            <TabsList
              className={cn(
                // mobile: horizontal scrolling underline tabs
                'w-full flex-row overflow-x-auto whitespace-nowrap',
                // desktop: vertical rail with section labels
                'md:h-auto md:flex-col md:items-stretch md:gap-0.5 md:overflow-visible md:border-b-0'
              )}
            >
              {/* ───── Account ───── */}
              <SettingsSectionLabel>Account</SettingsSectionLabel>
              {tabOpen('profile') && <SettingsTab value="profile" icon={User}>Profile</SettingsTab>}
              {tabOpen('appearance') && <SettingsTab value="appearance" icon={Palette}>Appearance</SettingsTab>}
              {tabOpen('notifications') && <SettingsTab value="notifications" icon={Bell}>Notifications</SettingsTab>}
              {tabOpen('security') && <SettingsTab value="security" icon={Shield}>Security</SettingsTab>}

              {/* ───── Billing ───── (admin/owner only — members
                  shouldn't see plan / payment details) */}
              {ownsPlan && tabOpen('subscription') && (
                <>
                  <SettingsSectionLabel>Billing</SettingsSectionLabel>
                  <SettingsTab value="subscription" icon={CreditCard}>Subscription</SettingsTab>
                </>
              )}
              {seesCreditUse && tabOpen('credits-used') && (
                <>
                  <SettingsSectionLabel>Credits</SettingsSectionLabel>
                  <SettingsTab value="credits-used" icon={CreditCard}>Credits used</SettingsTab>
                </>
              )}

              {/* ───── Workspace ───── */}
              <SettingsSectionLabel>Workspace</SettingsSectionLabel>
              {tabOpen('capacity') && <SettingsTab value="capacity" icon={Activity}>Capacity</SettingsTab>}
              {canManageSettings && tabOpen('organization') && (
                <SettingsTab value="organization" icon={Building2}>Organization</SettingsTab>
              )}
              {canManageSettings && tabOpen('audit-log') && (
                <SettingsTab value="audit-log" icon={Shield}>Audit log</SettingsTab>
              )}
              {tabOpen('mfa') && <SettingsTab value="mfa" icon={Shield}>Two-factor</SettingsTab>}
              {tabOpen('connectors') && <SettingsTab value="connectors" icon={Plug}>Connectors</SettingsTab>}

              {/* ───── Help ───── */}
              {tabOpen('support') && (
                <>
                  <SettingsSectionLabel>Help</SettingsSectionLabel>
                  <SettingsTab value="support" icon={LifeBuoy}>Contact us</SettingsTab>
                </>
              )}

            </TabsList>
          </div>

          <div className="min-w-0 max-w-5xl [&>[role=tabpanel]]:mt-0">
          {noTabOpen && (
            <p role="status" className="rounded-lg border border-border px-4 py-6 text-sm text-muted-foreground">
              Settings are not open for you. Ask the owner of your organisation if you need them.
            </p>
          )}

          {/* APPEARANCE TAB */}
          {tabOpen('appearance') && <TabsContent value="appearance">
            <AppearanceSettings />
          </TabsContent>}

          {/* CAPACITY TAB */}
          {tabOpen('capacity') && <TabsContent value="capacity">
            <CapacitySettings />
          </TabsContent>}

          {/* AUDIT LOG TAB — admin/owner only. */}
          {canManageSettings && tabOpen('audit-log') && (
            <TabsContent value="audit-log">
              <AuditLogSettingsTab />
            </TabsContent>
          )}

          {/* CONNECTORS TAB — Claude, ChatGPT and Slack */}
          {tabOpen('connectors') && <TabsContent value="connectors">
            <ConnectorsTab orgId={organization?.organizationId ?? null} userId={user?.userId ?? ''} people={organization?.members ?? []} />
          </TabsContent>}

          {/* CONTACT US TAB */}
          {tabOpen('support') && <TabsContent value="support">
            <SupportTab name={user?.displayName || user?.email || ''} email={user?.email || ''} organization={organization?.name} />
          </TabsContent>}

          {/* MFA TAB */}
          {tabOpen('mfa') && <TabsContent value="mfa">
            <MfaSettingsTab />
            {/* Logging in with a fingerprint, a face or a screen lock: shown once passkeys are on for the site. */}
            <PasskeysCard />
          </TabsContent>}

          {/* ORGANIZATION TAB — owner/admin only */}
          {canManageSettings && tabOpen('organization') && (
            <TabsContent value="organization">
              <OrganizationSettings />
            </TabsContent>
          )}

          {/* PROFILE TAB */}
          {tabOpen('profile') && <TabsContent value="profile">
            <Card>
              <CardHeader>
                <CardTitle>Profile Information</CardTitle>
                <CardDescription>Update your personal details</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center gap-6">
                  <Avatar className="w-20 h-20">
                    <AvatarImage src={user?.photoURL} />
                    <AvatarFallback className="bg-primary/10 text-primary text-2xl">
                      {user?.displayName?.charAt(0).toUpperCase() || "U"}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleChangePhoto}
                    />
                    <Button
                      variant="outline"
                      onClick={() => photoInputRef.current?.click()}
                      disabled={photoLoading}
                    >
                      {photoLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Camera className="w-4 h-4" />
                      )}
                      Change Photo
                    </Button>
                  </div>
                </div>
                <Separator />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label>Display Name</Label>
                    <Input
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Timezone</Label>
                    <Select value={timezone} onValueChange={setTimezone}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TIMEZONES.map((tz) => (
                          <SelectItem key={tz} value={tz}>{tz}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Email</Label>
                    <Input
                      type="email"
                      value={email}
                      disabled
                      className="bg-muted/50 text-muted-foreground"
                    />
                    <p className="text-xs text-muted-foreground">
                      Email cannot be changed
                    </p>
                  </div>
                </div>
                <Button
                  onClick={handleSaveProfile}
                  disabled={profileLoading}
                 
                >
                  {profileLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  Save Changes
                </Button>
              </CardContent>
            </Card>
          </TabsContent>}

          {/* NOTIFICATIONS TAB */}
          {tabOpen('notifications') && <TabsContent value="notifications">
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div>
                  <CardTitle>Notification Preferences</CardTitle>
                  <CardDescription>Choose how you want to be notified</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    aria-live="polite"
                    className={`flex items-center gap-1.5 text-xs transition-opacity duration-200 ${
                      notifSaveState === 'idle'
                        ? 'opacity-0 pointer-events-none'
                        : 'opacity-100'
                    } ${notifSaveState === 'saved' ? 'text-success' : 'text-muted-foreground'}`}
                  >
                    {notifSaveState === 'saving' ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Saving…
                      </>
                    ) : notifSaveState === 'saved' ? (
                      <>
                        <span className="inline-flex w-1.5 h-1.5 rounded-full bg-success" />
                        Saved
                      </>
                    ) : null}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-xs"
                    onClick={() => {
                      const allOn = Object.values(notifications).every((v) => v !== false);
                      handleNotificationsBulk(!allOn);
                    }}
                  >
                    {Object.values(notifications).every((v) => v !== false)
                      ? 'Pause all'
                      : 'Enable all'}
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                <section>
                  <p className="text-xs font-medium text-muted-foreground mb-3">
                    Channels
                  </p>
                  <div className="rounded-lg border border-border divide-y divide-border/60 overflow-hidden bg-card">
                    {(
                      [
                        {
                          key: 'email',
                          label: 'Email',
                          desc: 'Receive notifications by email',
                        },
                        {
                          key: 'push',
                          label: 'Browser & desktop push',
                          desc: 'In-app banners and (when enabled) browser push',
                        },
                      ] as const
                    ).map(({ key, label, desc }) => {
                      const value = notifications[key] !== false;
                      return (
                        <div
                          key={key}
                          className={`flex items-center justify-between px-4 py-3 transition-colors ${
                            value ? '' : 'bg-muted/30'
                          }`}
                        >
                          <div className="min-w-0 pr-4">
                            <p className="font-medium text-sm">{label}</p>
                            <p className="text-xs text-muted-foreground">{desc}</p>
                          </div>
                          <Switch
                            checked={value}
                            onCheckedChange={(checked) => handleNotificationChange(key, checked)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section>
                  <p className="text-xs font-medium text-muted-foreground mb-3">
                    What you get notified about
                  </p>
                  <div className="rounded-lg border border-border divide-y divide-border/60 overflow-hidden bg-card">
                    {(
                      [
                        {
                          key: 'taskAssigned',
                          label: 'Task assignments',
                          desc: 'When a task is assigned to you',
                        },
                        {
                          key: 'taskCompleted',
                          label: 'Task completion',
                          desc: 'When tasks you created are completed',
                        },
                        {
                          key: 'projectUpdates',
                          label: 'Project updates',
                          desc: 'Comments, status changes, mentions',
                        },
                        {
                          key: 'projectChatMessage',
                          label: 'Project chat',
                          desc: 'When someone posts in a project chat you belong to',
                        },
                      ] as const
                    ).map(({ key, label, desc }) => {
                      const value = notifications[key] !== false;
                      return (
                        <div
                          key={key}
                          className={`flex items-center justify-between px-4 py-3 transition-colors ${
                            value ? '' : 'bg-muted/30'
                          }`}
                        >
                          <div className="min-w-0 pr-4">
                            <p className="font-medium text-sm">{label}</p>
                            <p className="text-xs text-muted-foreground">{desc}</p>
                          </div>
                          <Switch
                            checked={value}
                            onCheckedChange={(checked) => handleNotificationChange(key, checked)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* The reminders the server sends by itself. Each switch stops the notice in the app and its email. */}
                <section>
                  <p className="text-xs font-medium text-muted-foreground mb-3">
                    Reminders
                  </p>
                  <div className="rounded-lg border border-border divide-y divide-border/60 overflow-hidden bg-card">
                    {REMINDER_PREF_KEYS.map((key) => {
                      const { label, desc } = REMINDER_PREFS[key];
                      const value = notifications[key] !== false;
                      return (
                        <div
                          key={key}
                          className={`flex items-center justify-between px-4 py-3 transition-colors ${
                            value ? '' : 'bg-muted/30'
                          }`}
                        >
                          <div className="min-w-0 pr-4">
                            <p className="font-medium text-sm">{label}</p>
                            <p className="text-xs text-muted-foreground">{desc}</p>
                          </div>
                          <Switch
                            aria-label={label}
                            checked={value}
                            onCheckedChange={(checked) => handleNotificationChange(key, checked)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>

                <p className="text-xs text-muted-foreground">
                  Saved to your account so in-app and email notifications follow these choices.
                </p>
              </CardContent>
            </Card>
          </TabsContent>}

          {/* SUBSCRIPTION TAB — admin/owner only. Wrapping the panel
              (not just the tab trigger) so deep-links like
              /settings?tab=subscription show nothing for members
              instead of leaking plan + payment details. */}
          {seesCreditUse && tabOpen('credits-used') && (
            <TabsContent value="credits-used" className="space-y-3">
              <CreditsUsage people={organization?.members ?? []} />
            </TabsContent>
          )}
          {ownsPlan && tabOpen('subscription') && <>
          {canManageSettings && (
          <TabsContent value="subscription" className="space-y-3">
            {/* What the team has left to spend, and what things cost. Not shown until credits exist. */}
            <CreditsCard
              topUp={{ currency: pricing.currency, symbol: pricing.currencySymbol }}
              thanks={searchParams.get('topup') === 'done'}
            />
            {/* Where they went: by area, by person, and the last lines. */}
            <CreditsUsage people={organization?.members ?? []} />
            <Card>
              <CardHeader>
                <CardTitle>Subscription</CardTitle>
                <CardDescription>
                  Every team starts on the free plan. Pay with Stripe for a
                  bigger plan. We email you when you buy and when it renews.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="p-4 rounded-lg border border-primary/30">
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-lg text-foreground">
                          {subscription?.status === "trial"
                            ? "Trial"
                            : subscription?.tier
                              ? `${subscription.tier.charAt(0).toUpperCase()}${subscription.tier.slice(1)} Plan`
                              : "No Plan"}
                        </p>
                        <Badge className="bg-primary/15 text-primary border border-primary/30">
                          {subscription?.status || "Unknown"}
                        </Badge>
                      </div>
                      {trialInfo && (
                        <>
                          <p className="text-sm text-primary mt-1">
                            {trialInfo.daysRemaining} days left in your
                            trial.
                          </p>
                          <p className="text-xs text-muted-foreground mt-1">
                            Trial ends:{" "}
                            {trialInfo.trialEndDate.toLocaleDateString()}
                          </p>
                        </>
                      )}
                      {subscription?.status === "active" &&
                        subscription.currentPeriodEnd && (
                          <p className="text-sm text-muted-foreground mt-1">
                            Next billing:{" "}
                            {new Date(
                              subscription.currentPeriodEnd,
                            ).toLocaleDateString()}{" "}
                            ({subscription.billingCycle}). Auto-renews unless
                            cancelled.
                          </p>
                        )}
                    </div>
                    <Button
                     
                      onClick={() => navigate("/pricing")}
                    >
                      {subscription?.status === "active"
                        ? "Change Plan"
                        : "Upgrade Plan"}
                    </Button>
                  </div>
                </div>

                {subscription?.status === "active" && (
                  <>
                    <div className="flex items-center justify-between p-4 border rounded-lg">
                      <div>
                        <p className="font-medium">Cancel at period end</p>
                        <p className="text-sm text-muted-foreground">
                          Turn off auto-renew. Access continues until period ends.
                        </p>
                      </div>
                      <Switch
                        checked={!!subscription?.cancelAtPeriodEnd}
                        disabled={cancelLoading}
                        onCheckedChange={handleCancelAtPeriodEnd}
                      />
                    </div>
                    <div className="flex items-center justify-between p-4 border rounded-lg border-primary/30 bg-primary/5">
                      <div>
                        <p className="font-medium">Cancel immediately</p>
                        <p className="text-sm text-muted-foreground">
                          End your subscription now. You lose paid access right away. You can re-subscribe anytime from Pricing.
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-primary/30 text-primary hover:bg-primary/10"
                        disabled={cancelNowLoading}
                        onClick={handleCancelNow}
                      >
                        {cancelNowLoading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          "Cancel now"
                        )}
                      </Button>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>
          )}
          </>}

          {/* SECURITY TAB */}
          {tabOpen('security') && <TabsContent value="security">
            <Card>
              <CardHeader>
                <CardTitle>Security Settings</CardTitle>
                <CardDescription>Keep your account secure</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div>
                  <h3 className="font-medium mb-3">Change Password</h3>
                  {user?.provider === "google" ? (
                    <p className="text-sm text-muted-foreground">
                      Not available for Google sign-in accounts.
                    </p>
                  ) : (
                    <div className="space-y-3 max-w-sm">
                      <div className="space-y-1">
                        <Label>Current Password</Label>
                        <Input
                          type="password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          placeholder="••••••••"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label>New Password</Label>
                        <Input
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="••••••••"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label>Confirm New Password</Label>
                        <Input
                          type="password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="••••••••"
                        />
                      </div>
                      <Button
                        variant="outline"
                        onClick={handleUpdatePassword}
                        disabled={passwordLoading}
                      >
                        {passwordLoading && (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        )}
                        Update Password
                      </Button>
                    </div>
                  )}
                </div>

                <Separator />

                <div>
                  <h3 className="font-medium mb-2 text-destructive">Danger Zone</h3>
                  <p className="text-sm text-muted-foreground mb-3">
                    To delete your account, contact our support team.
                  </p>
                  <Button variant="destructive" onClick={handleDeleteAccount}>
                    Request Account Deletion
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>}
          </div>
        </Tabs>
        </div>
        </div>
      </main>
  );
};

// ────────────────────────────────────────────────────────────────────────────
// Settings tab primitives — keep the JSX in the main render tight.
// Vertical-on-desktop sidebar item; collapses to horizontal pill on mobile.
// ────────────────────────────────────────────────────────────────────────────
const SettingsTab: React.FC<{
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}> = ({ value, icon: Icon, children }) => (
  <TabsTrigger
    value={value}
    className={cn(
      'shrink-0',
      // desktop full-width left-aligned row, filled when active
      'md:mb-0 md:h-8 md:w-full md:justify-start md:rounded-md md:border-b-0 md:px-3 md:data-[state=active]:bg-secondary'
    )}
  >
    <Icon className="h-4 w-4" />
    {children}
  </TabsTrigger>
);

const SettingsSectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  // Hidden on mobile (no room), shown as a small label on desktop.
  <p className="hidden md:block px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground first:pt-1">
    {children}
  </p>
);

export default Settings;
