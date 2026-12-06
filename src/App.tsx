/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { COMPANY, companyCrLabel } from "./companyInfo.js";
import React, { useState, useEffect, useRef, useCallback, Suspense, lazy } from "react";
import VisitorExperience from "./components/VisitorExperience.js";
import CinematicSkyline from "./components/CinematicSkyline.js";
import CookieConsent from "./components/CookieConsent.js";
import AppBadges, { InstallBar } from "./components/AppBadges.js";
import NotificationBell from "./components/NotificationBell.js";
import PasswordInput from "./components/ui/PasswordInput.js";
import { trackEvent } from "./lib/analytics.js";
import { User, UserRole, Organization, OrganizationType, VerificationStatus, TransactionType, ApplicationStatus, AgentType, getEffectiveAgentType } from "./types.js";
import { useCurrency, CURRENCIES, CurrencyCode } from "./currencyContext.js";
import { useTheme } from "./hooks/useTheme.js";
import { stripLang, withLang } from "./lib/seo.js";
import { realPhoto } from "./lib/stockPhotos.js";
import PopularSearches from "./components/PopularSearches.js";
import { homeTitle } from "./lib/pageTitle.js";
import {
  Globe,
  UserCheck,
  Eye,
  ShieldCheck,
  Building2,
  LogIn,
  LogOut,
  UserPlus,
  LayoutDashboard,
  User as UserIcon,
  X,
  Check,
  ArrowRight,
  Menu,
  Sun,
  Moon
} from "lucide-react";

const AgentWorkspace = lazy(() => import("./components/AgentWorkspace.js"));
const AgencyWorkspace = lazy(() => import("./components/AgencyWorkspace.js"));
const DeveloperWorkspace = lazy(() => import("./components/DeveloperWorkspace.js"));
const ControlCenter = lazy(() => import("./components/ControlCenter.js"));
const OnboardingStatusView = lazy(() => import("./components/OnboardingStatusView.js"));

const DashboardLoader = ({ isRtl }: { isRtl: boolean }) => (
  <div className="text-center py-12 bg-surface rounded-xl border border-border">
    <div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
    <p className="text-sm text-ink-muted">
      {isRtl ? "جاري تحميل لوحة التحكم..." : "Loading workspace environment..."}
    </p>
  </div>
);

export default function App() {
  // Arabic lives at /ar/... (a real URL search engines can index); the language toggle moves
  // between the two versions of the same page.
  const [isRtl, setIsRtl] = useState<boolean>(() => stripLang(window.location.pathname).lang === "ar");
  const toggleLanguage = () => {
    if (viewMode === "MARKETPLACE") {
      // Full navigation: the server renders the other language's title, description and content.
      const { path } = stripLang(window.location.pathname);
      window.location.assign(withLang(path, isRtl ? "en" : "ar") + window.location.search);
    } else {
      setIsRtl(!isRtl); // signed-in workspaces have no per-language URL
    }
  };
  // The app has started and replaced the server-rendered text: tell index.html's rule to stand down
  // (and its 10-second safety net not to reveal anything).
  useEffect(() => {
    document.getElementById("root")?.removeAttribute("data-ssr");
  }, []);
  useEffect(() => {
    const onPop = () => setIsRtl(stripLang(window.location.pathname).lang === "ar");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const { activeCurrency, setActiveCurrency } = useCurrency();
  const { resolved: resolvedTheme, toggle: toggleTheme } = useTheme();
  const [viewMode, setViewMode] = useState<"MARKETPLACE" | "DASHBOARD">("MARKETPLACE");
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    // A corrupted/stale localStorage value (e.g. the literal string "undefined" left behind by
    // an earlier failed write) must never crash the whole app - this runs synchronously during
    // the very first render, before any effect or error boundary could recover from it.
    const saved = localStorage.getItem("nerou_user");
    if (!saved) return null;
    try {
      return JSON.parse(saved);
    } catch (e) {
      console.error("Failed to parse saved user, clearing corrupted value:", e);
      localStorage.removeItem("nerou_user");
      return null;
    }
  });
  
  const [currentOrg, setCurrentOrg] = useState<Organization | null>(null);

  // Footer navigation requests: the footer lives outside VisitorExperience (which owns the
  // marketplace's internal tab state), so we hand it a one-shot navigation request that
  // VisitorExperience consumes and clears.
  const [visitorNavRequest, setVisitorNavRequest] = useState<{ tab: string; transType?: string; directoryMode?: "AGENT" | "AGENCY" | "DEVELOPER" } | null>(null);
  const navigateFooter = (tab: string, transType?: string, directoryMode?: "AGENT" | "AGENCY" | "DEVELOPER") => {
    setViewMode("MARKETPLACE");
    setVisitorNavRequest({ tab, transType, directoryMode });
  };

  // Authentication Modals states
  const [isLoginOpen, setIsLoginOpen] = useState<boolean>(false);
  const [isSignupOpen, setIsSignupOpen] = useState<boolean>(false);

  // Mobile nav drawer state
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState<boolean>(false);

  // Transparent header (floats over the marketplace hero photo until the user scrolls past it)
  const [isScrolled, setIsScrolled] = useState<boolean>(false);
  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 40);
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);
  // an open phone menu has a light panel, so the header turns solid (dark logo) while it is open
  const heroTransparent = viewMode === "MARKETPLACE" && !isScrolled && !isMobileMenuOpen;

  // Keep the browser tab title in sync with which top-level view is active - previously the
  // whole SPA shared one static <title> from index.html regardless of marketplace vs.
  // dashboard, which showed up wrong in browser history/tab-switching and any share action.
  // The server writes a specific title for every public page (listing, area, landing page...), so
  // the marketplace view must not overwrite it with a generic one - search engines that render the
  // page would otherwise see that instead. Only the dashboard sets its own, and leaving it
  // restores the home title.
  const wasDashboardRef = React.useRef(false);
  useEffect(() => {
    const base = "Nerou Finder";
    if (viewMode === "DASHBOARD") {
      wasDashboardRef.current = true;
      document.title = isRtl ? `لوحة التحكم | ${base}` : `Dashboard | ${base}`;
    } else if (wasDashboardRef.current) {
      wasDashboardRef.current = false;
      document.title = homeTitle(isRtl);
    }
  }, [viewMode, isRtl]);

  // Form states
  const [loginEmail, setLoginEmail] = useState<string>("");
  const [loginPassword, setLoginPassword] = useState<string>("");
  const [authError, setAuthError] = useState<string>("");
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [require2fa, setRequire2fa] = useState<boolean>(false);
  const [twoFactorUserId, setTwoFactorUserId] = useState<string>("");
  const [twoFactorCode, setTwoFactorCode] = useState<string>("");

  // Email OTP verification (signup/login) - a self-service signup withholds full access until
  // this code is confirmed (see POST /api/auth/signup's requiresVerification response).
  const [requiresEmailVerification, setRequiresEmailVerification] = useState<boolean>(false);
  const [otpVerifyEmail, setOtpVerifyEmail] = useState<string>("");
  const [otpCode, setOtpCode] = useState<string>("");
  const [otpResendStatus, setOtpResendStatus] = useState<"" | "sending" | "sent">("");

  // Forgot / reset password
  const [isForgotPasswordOpen, setIsForgotPasswordOpen] = useState<boolean>(false);
  const [forgotPasswordEmail, setForgotPasswordEmail] = useState<string>("");
  const [forgotPasswordSent, setForgotPasswordSent] = useState<boolean>(false);
  const [resetPasswordToken, setResetPasswordToken] = useState<string>("");
  const [resetPasswordValue, setResetPasswordValue] = useState<string>("");
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState<string>("");
  const [resetPasswordDone, setResetPasswordDone] = useState<boolean>(false);

  // Sign up form states
  const [signupName, setSignupName] = useState<string>("");
  const [signupEmail, setSignupEmail] = useState<string>("");
  const [signupPassword, setSignupPassword] = useState<string>("");
  const [signupPasswordConfirm, setSignupPasswordConfirm] = useState<string>("");
  const [signupPhone, setSignupPhone] = useState<string>("");
  const [signupRole, setSignupRole] = useState<UserRole>(UserRole.AGENT);
  const [signupOrgName, setSignupOrgName] = useState<string>("");
  const [signupOrgType, setSignupOrgType] = useState<OrganizationType>(OrganizationType.AGENCY);
  const [signupSuccess, setSignupSuccess] = useState<boolean>(false);
  const [signupPlanId, setSignupPlanId] = useState<string>("plan-basic");

  // Load invitation token from URL on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");
    if (token) {
      fetch(`/api/invitations/${token}`)
        .then(res => {
          if (res.ok) return res.json();
          throw new Error("Invalid or expired invitation token.");
        })
        .then(data => {
          setSignupEmail(data.invitation.email);
          setSignupRole(UserRole.AGENT);
          sessionStorage.setItem("inviteToken", token);
          setIsSignupOpen(true);
        })
        .catch(err => {
          console.error("Invitation lookup failed:", err);
        });
    }
  }, []);

  // Load password-reset token from URL on mount (the link mailed by POST /api/auth/forgot-password)
  // - cleared from the visible URL the same way as the campaignId/ref captures below.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("resetToken");
    if (token) {
      setResetPasswordToken(token);
      params.delete("resetToken");
      const newSearch = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (newSearch ? `?${newSearch}` : ""));
    }
  }, []);

  // FIX 6: ad-lead attribution - capture ?campaignId= from a campaign's shareable link once
  // on initial load and persist it for the visitor's session, so a lead they eventually
  // submit (potentially after browsing several properties) can be credited to the campaign
  // that brought them in. Cleared from the visible URL so it doesn't linger in the bar.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const campaignId = params.get("campaignId");
    if (campaignId) {
      sessionStorage.setItem("attributionCampaignId", campaignId);
      params.delete("campaignId");
      const newSearch = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (newSearch ? `?${newSearch}` : ""));
    }
  }, []);

  // Referral Program: capture ?ref=CODE from a shared referral link once on initial load and
  // persist it for the signup form (see handleSignupSubmit below), mirroring the campaignId
  // capture just above. Cleared from the visible URL the same way.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get("ref");
    if (ref) {
      sessionStorage.setItem("referralCode", ref);
      params.delete("ref");
      const newSearch = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (newSearch ? `?${newSearch}` : ""));
    }
  }, []);

  // Keep state sync notifications
  const [syncCount, setSyncCount] = useState<number>(0);
  const handleDatabaseRefresh = () => {
    setSyncCount(prev => prev + 1);
  };

  useEffect(() => {
    const saved = localStorage.getItem("nerou_user");
    if (saved) {
      try {
        setCurrentUser(JSON.parse(saved));
      } catch (e) {
        console.error("Failed to parse saved user:", e);
      }
    }
  }, [syncCount]);

  useEffect(() => {
    // Sync direction and language based on RTL flag
    document.documentElement.dir = isRtl ? "rtl" : "ltr";
    document.documentElement.lang = isRtl ? "ar" : "en";
  }, [isRtl]);

  // Read preset subscription plan from Plans page
  useEffect(() => {
    if (isSignupOpen) {
      const preset = sessionStorage.getItem("presetPlanId");
      if (preset) {
        if (preset === "plan-developer") {
          setSignupRole(UserRole.DEVELOPER_ADMIN);
          setSignupOrgType(OrganizationType.DEVELOPER);
        } else {
          setSignupRole(UserRole.AGENCY_ADMIN);
          setSignupOrgType(OrganizationType.AGENCY);
        }
        setSignupPlanId(preset);
      } else {
        setSignupPlanId("plan-basic");
      }
    }
  }, [isSignupOpen]);

  // Fetch Organization whenever currentUser changes
  useEffect(() => {
    if (currentUser?.orgId) {
      fetch("/api/organizations")
        .then(res => res.json())
        .then((orgs: Organization[]) => {
          const matched = orgs.find(o => o.id === currentUser.orgId);
          if (matched) {
            setCurrentOrg(matched);
          }
        })
        .catch(err => console.error("Error fetching user organization:", err));
    } else {
      setCurrentOrg(null);
    }
  }, [currentUser]);

  // Save/clean user session in localStorage
  const handleSetUser = (user: User | null, token?: string) => {
    setCurrentUser(user);
    if (user) {
      localStorage.setItem("nerou_user", JSON.stringify(user));
      if (token) {
        localStorage.setItem("token", token);
      }
      setViewMode("DASHBOARD");
    } else {
      localStorage.removeItem("nerou_user");
      localStorage.removeItem("token");
      setViewMode("MARKETPLACE");
    }
  };

  // Account sync. currentUser used to be a snapshot taken at login and never refreshed, so when
  // an admin approved a step of someone's onboarding (payment confirmed, documents verified,
  // account activated) they saw nothing change until they signed out and back in. This refetches
  // the real state from GET /api/auth/me on page load, on tab focus, on a timer, and instantly
  // when the server pushes an account_updated notification over the WebSocket.
  // Deliberately does NOT go through handleSetUser, which also forces the dashboard view open.
  const currentUserRef = useRef<User | null>(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const refreshAccount = useCallback(async () => {
    const token = localStorage.getItem("token");
    if (!token || !currentUserRef.current) return;
    try {
      const res = await fetch("/api/auth/me", { headers: { Authorization: `Bearer ${token}` } });
      // The token is dead or the account no longer exists - the session can't be valid.
      if (res.status === 401 || res.status === 404) {
        handleSetUser(null);
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.user) return;
      if (JSON.stringify(currentUserRef.current) !== JSON.stringify(data.user)) {
        localStorage.setItem("nerou_user", JSON.stringify(data.user));
        setCurrentUser(data.user);
      }
      setCurrentOrg(prev => (JSON.stringify(prev) === JSON.stringify(data.organization) ? prev : data.organization));
    } catch (err) {
      console.error("Account sync failed:", err);
    }
  }, []);

  const isAwaitingApproval =
    !!currentUser &&
    ((!!currentUser.applicationStatus && currentUser.applicationStatus !== ApplicationStatus.ACTIVE) ||
      currentUser.verificationStatus !== VerificationStatus.APPROVED);

  useEffect(() => {
    if (!currentUser?.id) return;
    refreshAccount();
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshAccount();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("nerou:refresh-account", refreshAccount);
    // Poll faster while the person is waiting on an approval; the WebSocket push normally beats
    // this, the timer is the safety net for when the socket is blocked or has dropped.
    const interval = setInterval(onVisible, isAwaitingApproval ? 20000 : 120000);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("nerou:refresh-account", refreshAccount);
      clearInterval(interval);
    };
  }, [currentUser?.id, isAwaitingApproval, refreshAccount]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError("");
    try {
      if (require2fa) {
        const res = await fetch("/api/auth/login-2fa", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: twoFactorUserId, code: twoFactorCode })
        });
        const data = await res.json();
        if (!res.ok) {
          setAuthError(data.error || "Failed to verify 2FA code.");
        } else {
          handleSetUser(data.user, data.token);
          setIsLoginOpen(false);
          setLoginEmail("");
          setLoginPassword("");
          setRequire2fa(false);
          setTwoFactorUserId("");
          setTwoFactorCode("");
        }
      } else {
        if (!loginEmail) return;
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: loginEmail, password: loginPassword })
        });
        const data = await res.json();
        if (!res.ok) {
          setAuthError(data.error || "Failed to log in.");
        } else if (data.requiresVerification) {
          setIsLoginOpen(false);
          setOtpVerifyEmail(data.email);
          setRequiresEmailVerification(true);
        } else if (data.require2fa) {
          setRequire2fa(true);
          setTwoFactorUserId(data.userId);
        } else {
          handleSetUser(data.user, data.token);
          setIsLoginOpen(false);
          setLoginEmail("");
          setLoginPassword("");
        }
      }
    } catch (err) {
      setAuthError("Failed to connect to authentication services.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleVerifyOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError("");
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: otpVerifyEmail, code: otpCode })
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || "Failed to verify code.");
      } else {
        handleSetUser(data.user, data.token);
        setRequiresEmailVerification(false);
        setOtpVerifyEmail("");
        setOtpCode("");
        setSignupSuccess(false);
        setSignupName("");
        setSignupEmail("");
        setSignupPassword(""); setSignupPasswordConfirm("");
        setSignupPhone("");
        setSignupOrgName("");
      }
    } catch (err) {
      setAuthError("Failed to connect to authentication services.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setOtpResendStatus("sending");
    setAuthError("");
    try {
      const res = await fetch("/api/auth/resend-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: otpVerifyEmail })
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || "Failed to resend code.");
        setOtpResendStatus("");
      } else {
        setOtpResendStatus("sent");
        setTimeout(() => setOtpResendStatus(""), 15000);
      }
    } catch (err) {
      setAuthError("Failed to connect to authentication services.");
      setOtpResendStatus("");
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError("");
    try {
      await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotPasswordEmail })
      });
      // Always show the same generic confirmation regardless of whether the address is
      // registered - the endpoint itself never reveals account existence either.
      setForgotPasswordSent(true);
    } catch (err) {
      setAuthError("Failed to connect to authentication services.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetPasswordValue !== resetPasswordConfirm) {
      setAuthError(isRtl ? "كلمتا المرور غير متطابقتين." : "The passwords do not match.");
      return;
    }
    setAuthLoading(true);
    setAuthError("");
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: resetPasswordToken, newPassword: resetPasswordValue })
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || "Failed to reset password.");
      } else {
        setResetPasswordDone(true);
      }
    } catch (err) {
      setAuthError("Failed to connect to authentication services.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signupEmail || !signupName || !signupPassword) return;
    if (signupPassword !== signupPasswordConfirm) {
      setAuthError(isRtl ? "كلمتا المرور غير متطابقتين." : "The passwords do not match.");
      return;
    }
    setAuthLoading(true);
    setAuthError("");
    try {
      const inviteToken = sessionStorage.getItem("inviteToken") || undefined;
      const referralCode = sessionStorage.getItem("referralCode") || undefined;
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: signupEmail,
          password: signupPassword,
          fullName: signupName,
          phone: signupPhone,
          role: signupRole,
          orgName: signupOrgName,
          orgType: signupOrgType,
          selectedPlanId: signupPlanId,
          inviteToken,
          referralCode
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || "Failed to sign up.");
      } else {
        sessionStorage.removeItem("presetPlanId");
        sessionStorage.removeItem("inviteToken");
        sessionStorage.removeItem("referralCode");
        trackEvent("subscription_plan_requested", "saas", signupPlanId);
        if (data.requiresVerification) {
          // Invitation-based signups skip this and go straight through the else branch below -
          // only a self-service signup needs to confirm the code just emailed to it.
          setIsSignupOpen(false);
          setOtpVerifyEmail(data.email);
          setRequiresEmailVerification(true);
        } else {
          setSignupSuccess(true);
          setTimeout(() => {
            handleSetUser(data.user, data.token);
            setIsSignupOpen(false);
            setSignupSuccess(false);
            setSignupName("");
            setSignupEmail("");
            setSignupPassword(""); setSignupPasswordConfirm("");
            setSignupPhone("");
            setSignupOrgName("");
          }, 1500);
        }
      }
    } catch (err) {
      setAuthError("Failed to register new account.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    handleSetUser(null);
  };

  // Determine which workspace interface to render based on user role
  const renderDashboard = () => {
    if (!currentUser) return null;

    // FIX3: onboarding approval-gate. Only AGENCY_ADMIN/DEVELOPER_ADMIN and INDEPENDENT_AGENT
    // signups are gated by applicationStatus - AGENCY_AGENT is ACTIVE from signup and governed
    // instead by their agency's live subscription (see AgentWorkspace's own banner for that).
    // CRITICAL: undefined applicationStatus always means grandfathered/active - never gate on it.
    const isGatedRole =
      currentUser.role === UserRole.AGENCY_ADMIN ||
      currentUser.role === UserRole.DEVELOPER_ADMIN ||
      (currentUser.role === UserRole.AGENT && getEffectiveAgentType(currentUser) === AgentType.INDEPENDENT_AGENT);
    const isGated = !!currentUser.applicationStatus && currentUser.applicationStatus !== ApplicationStatus.ACTIVE && isGatedRole;

    if (isGated) {
      return (
        <OnboardingStatusView
          user={currentUser}
          org={currentOrg}
          isRtl={isRtl}
        />
      );
    }

    switch (currentUser.role) {
      case UserRole.AGENT:
        return (
          <AgentWorkspace
            agent={currentUser}
            onRefreshAll={handleDatabaseRefresh}
            isRtl={isRtl}
          />
        );
      case UserRole.AGENCY_ADMIN:
        return currentOrg ? (
          <AgencyWorkspace
            agency={currentOrg}
            currentUser={currentUser}
            onRefreshAll={handleDatabaseRefresh}
            isRtl={isRtl}
          />
        ) : (
          <div className="text-center py-12 bg-surface rounded-xl border border-border">
            <div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
            <p className="text-sm text-ink-muted">
              {isRtl ? "جاري تحميل بيانات المكتب..." : "Loading organization environment..."}
            </p>
          </div>
        );
      case UserRole.DEVELOPER_ADMIN:
        return currentOrg ? (
          <DeveloperWorkspace
            developer={currentOrg}
            currentUser={currentUser}
            onRefreshAll={handleDatabaseRefresh}
            isRtl={isRtl}
          />
        ) : (
          <div className="text-center py-12 bg-surface rounded-xl border border-border">
            <div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
            <p className="text-sm text-ink-muted">
              {isRtl ? "جاري تحميل بيانات المطور..." : "Loading developer enterprise portal..."}
            </p>
          </div>
        );
      case UserRole.PLATFORM_ADMIN:
      case UserRole.SUPER_ADMIN:
        return (
          <ControlCenter
            onRefreshAll={handleDatabaseRefresh}
            isRtl={isRtl}
            currentUser={currentUser}
          />
        );
      default:
        return (
          <div className="text-center py-12 bg-surface rounded-xl border border-border max-w-md mx-auto space-y-4">
            <ShieldCheck size={48} className="mx-auto text-amber-500" />
            <h4 className="text-lg font-bold font-serif">
              {isRtl ? "حساب قيد الانتظار" : "Awaiting Verification"}
            </h4>
            <p className="text-xs text-ink-muted leading-relaxed px-4">
              {isRtl
                ? "شكراً لتسجيلك! حسابك كمستخدم عادي أو شريك قيد المراجعة حالياً من قبل مدراء المنصة. ستتمكن من تصفح لوحة التحكم فور اعتماد ملفك."
                : "Thank you for registering. Your profile is currently being audited by the platform administrator. Once approved, your custom partner suite will be unlocked."}
            </p>
            <button
              onClick={() => setViewMode("MARKETPLACE")}
              className="px-4 py-2 bg-chrome text-white text-xs font-bold rounded-lg uppercase tracking-wide hover:bg-chrome-hover"
            >
              {isRtl ? "العودة إلى المعرض" : "Back to Public Marketplace"}
            </button>
          </div>
        );
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink font-sans flex flex-col justify-between">
      
      {/* Main Header: floats transparently over the marketplace hero photo at the top of the
          page, then transitions to its normal solid appearance once the user scrolls past it. */}
      <header
        className={`sticky top-0 z-40 transition-colors duration-300 backdrop-blur-sm ${
          heroTransparent
            ? "border-b border-transparent shadow-none bg-transparent"
            : "border-b border-border shadow-[0_1px_0_0_rgba(191,155,48,0.18)] bg-surface/95"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between">

          {/* Brand logo */}
          <div className="flex items-center gap-3">
            <div
              dir="ltr"
              className="flex items-center gap-2 select-none cursor-pointer"
              onClick={() => setViewMode("MARKETPLACE")}
            >
              <span className={`font-serif text-lg tracking-[0.2em] font-semibold transition-colors duration-300 ${heroTransparent ? "text-white" : "text-ink"}`}>NEROU</span>
              <span className={`font-serif text-lg tracking-wider font-bold transition-colors duration-300 ${heroTransparent ? "text-[#dcc48e]" : "text-gold"}`}>FINDER</span>
            </div>
          </div>

          {/* Nav Controls (desktop) */}
          <div className="hidden md:flex items-center gap-2 md:gap-4">

            {/* View switcher for logged in users */}
            {currentUser && (
              <div className="flex items-center bg-ink-inverse border border-border rounded-lg p-0.5 shadow-xs">
                <button
                  onClick={() => setViewMode("MARKETPLACE")}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    viewMode === "MARKETPLACE"
                      ? "bg-surface text-ink shadow-xs border border-border"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <Eye size={13} />
                  <span>{isRtl ? "المعرض" : "Marketplace"}</span>
                </button>
                <button
                  onClick={() => setViewMode("DASHBOARD")}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    viewMode === "DASHBOARD"
                      ? "bg-chrome text-gold shadow-xs"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <LayoutDashboard size={13} />
                  <span>{isRtl ? "لوحة التحكم" : "Dashboard"}</span>
                </button>
              </div>
            )}

            {/* Language Toggle */}
            <button
              onClick={toggleLanguage}
              className="px-3 py-1.5 bg-surface/70 backdrop-blur-sm border border-border hover:border-gold/60 hover:bg-surface-2 rounded-full transition-colors cursor-pointer text-ink flex items-center gap-1.5 text-xs font-semibold"
              title={isRtl ? "Switch to English" : "تحويل إلى العربية"}
            >
              <Globe size={14} />
              <span>{isRtl ? "English" : "العربية"}</span>
            </button>

            {/* Dark mode toggle */}
            <button
              onClick={toggleTheme}
              className="p-2 bg-surface/70 backdrop-blur-sm border border-border hover:border-gold/60 hover:bg-surface-2 rounded-full transition-colors cursor-pointer text-ink"
              title={
                resolvedTheme === "dark"
                  ? (isRtl ? "التحويل إلى الوضع الفاتح" : "Switch to light mode")
                  : (isRtl ? "التحويل إلى الوضع الداكن" : "Switch to dark mode")
              }
              aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {resolvedTheme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            </button>

            {/* Currency Selector */}
            <div className="flex items-center bg-surface/70 backdrop-blur-sm border border-border rounded-full p-0.5">
              {(Object.keys(CURRENCIES) as CurrencyCode[]).map((code) => {
                const config = CURRENCIES[code];
                const active = activeCurrency === code;
                return (
                  <button
                    key={code}
                    onClick={() => setActiveCurrency(code)}
                    className={`px-2.5 py-1 rounded-full text-[10px] font-semibold tracking-wide transition-all cursor-pointer ${
                      active
                        ? "bg-chrome text-white shadow-sm"
                        : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    {isRtl ? config.symbolAr : config.code}
                  </button>
                );
              })}
            </div>

            {/* Auth Buttons */}
            {!currentUser ? (
              <div className="flex items-center gap-1 md:gap-2">
                <button
                  onClick={() => setIsLoginOpen(true)}
                  className={`px-2.5 py-1.5 text-xs font-bold rounded-lg flex items-center gap-1 transition-all cursor-pointer ${
                    heroTransparent
                      ? "border border-white/40 hover:bg-white/10 text-white"
                      : "border border-border hover:bg-surface-2 text-ink"
                  }`}
                >
                  <LogIn size={14} />
                  <span className="hidden sm:inline">{isRtl ? "تسجيل دخول" : "Log In"}</span>
                </button>
                <button
                  onClick={() => setIsSignupOpen(true)}
                  className="px-2.5 py-1.5 text-xs font-bold bg-chrome hover:bg-chrome-hover text-white rounded-lg flex items-center gap-1 transition-all cursor-pointer"
                >
                  <UserPlus size={14} />
                  <span className="hidden sm:inline">{isRtl ? "شريك جديد" : "Sign Up"}</span>
                </button>
              </div>
            ) : (
              <div className={`flex items-center gap-3 border-l pl-3 transition-colors duration-300 ${heroTransparent ? "border-white/30" : "border-border"}`}>
                <NotificationBell isRtl={isRtl} />
                <div className="hidden md:flex flex-col text-right leading-tight">
                  <span className={`text-xs font-bold transition-colors duration-300 ${heroTransparent ? "text-white" : "text-ink"}`}>{currentUser.fullName}</span>
                  <span className="text-[10px] font-semibold text-gold uppercase tracking-wider">
                    {currentUser.role.replace("_", " ")}
                  </span>
                </div>
                {realPhoto(currentUser.avatarUrl) ? (
                  <img
                    src={realPhoto(currentUser.avatarUrl)}
                    alt={currentUser.fullName}
                    className="w-8 h-8 rounded-full object-cover border border-gold"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full border border-gold bg-gold text-black font-bold text-xs flex items-center justify-center">
                    {currentUser.fullName.charAt(0)}
                  </div>
                )}
                <button
                  onClick={handleLogout}
                  className="p-2 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer transition-colors"
                  title={isRtl ? "تسجيل الخروج" : "Log Out"}
                >
                  <LogOut size={15} />
                </button>
              </div>
            )}

          </div>

          {/* Mobile hamburger toggle */}
          <button
            onClick={() => setIsMobileMenuOpen(prev => !prev)}
            className="md:hidden p-2.5 -mr-1 rtl:mr-0 rtl:-ml-1 bg-ink-inverse border border-border hover:bg-surface-2 rounded-lg text-ink cursor-pointer transition-colors"
            aria-label={isRtl ? "فتح القائمة" : "Open menu"}
            aria-expanded={isMobileMenuOpen}
          >
            {isMobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>

        </div>

        {/* Mobile Nav Drawer */}
        {isMobileMenuOpen && (
          <div className="md:hidden border-t border-border bg-surface px-5 py-5 space-y-5 max-h-[calc(100vh-4rem)] overflow-y-auto shadow-[0_28px_40px_-28px_rgba(14,27,46,0.5)] animate-in fade-in slide-in-from-top-2 duration-200">

            {/* View switcher for logged in users */}
            {currentUser && (
              <div className="flex items-center bg-ink-inverse border border-border rounded-lg p-1 shadow-xs">
                <button
                  onClick={() => { setViewMode("MARKETPLACE"); setIsMobileMenuOpen(false); }}
                  className={`flex-1 px-3 py-2.5 rounded-md text-sm font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    viewMode === "MARKETPLACE"
                      ? "bg-surface text-ink shadow-xs border border-border"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <Eye size={15} />
                  <span>{isRtl ? "المعرض" : "Marketplace"}</span>
                </button>
                <button
                  onClick={() => { setViewMode("DASHBOARD"); setIsMobileMenuOpen(false); }}
                  className={`flex-1 px-3 py-2.5 rounded-md text-sm font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    viewMode === "DASHBOARD"
                      ? "bg-chrome text-gold shadow-xs"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <LayoutDashboard size={15} />
                  <span>{isRtl ? "لوحة التحكم" : "Dashboard"}</span>
                </button>
              </div>
            )}

            {/* Language and appearance */}
            <div className="grid grid-cols-2 gap-3">
              <button onClick={toggleLanguage} className="group text-start p-3.5 rounded-2xl border border-border bg-ink-inverse hover:border-gold/60 hover:bg-surface-2 transition-all cursor-pointer active:scale-[0.98]">
                <span className={`block text-[10px] font-semibold text-ink-faint uppercase mb-2 ${isRtl ? "" : "tracking-[0.14em]"}`}>{isRtl ? "اللغة" : "Language"}</span>
                <span className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-xl bg-chrome text-white flex items-center justify-center shrink-0"><Globe size={17} /></span>
                  <span className="text-sm font-semibold text-ink leading-tight">{isRtl ? "English" : "العربية"}</span>
                </span>
              </button>
              <button onClick={toggleTheme} className="group text-start p-3.5 rounded-2xl border border-border bg-ink-inverse hover:border-gold/60 hover:bg-surface-2 transition-all cursor-pointer active:scale-[0.98]">
                <span className={`block text-[10px] font-semibold text-ink-faint uppercase mb-2 ${isRtl ? "" : "tracking-[0.14em]"}`}>{isRtl ? "المظهر" : "Appearance"}</span>
                <span className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-xl bg-chrome text-white flex items-center justify-center shrink-0">
                    {resolvedTheme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
                  </span>
                  <span className="text-sm font-semibold text-ink leading-tight">
                    {resolvedTheme === "dark"
                      ? (isRtl ? "الوضع الفاتح" : "Light mode")
                      : (isRtl ? "الوضع الداكن" : "Dark mode")}
                  </span>
                </span>
              </button>
            </div>

            {/* Currency */}
            <div>
              <span className={`block text-[10px] font-semibold text-ink-faint uppercase mb-2 ${isRtl ? "" : "tracking-[0.14em]"}`}>{isRtl ? "العملة" : "Currency"}</span>
              <div className="flex items-center bg-ink-inverse border border-border rounded-2xl p-1">
                {(Object.keys(CURRENCIES) as CurrencyCode[]).map((code) => {
                  const config = CURRENCIES[code];
                  const active = activeCurrency === code;
                  return (
                    <button
                      key={code}
                      onClick={() => setActiveCurrency(code)}
                      className={`flex-1 px-2 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                        active
                          ? "bg-chrome text-white shadow-sm"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      {isRtl ? config.symbolAr : config.code}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Auth Buttons / User info */}
            {!currentUser ? (
              <div className="flex flex-col gap-2">
                <button
                  onClick={() => { setIsLoginOpen(true); setIsMobileMenuOpen(false); }}
                  className="w-full px-3 py-3.5 text-sm font-semibold border border-border hover:border-gold/60 hover:bg-surface-2 rounded-xl text-ink flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.98]"
                >
                  <LogIn size={16} />
                  <span>{isRtl ? "تسجيل دخول" : "Log In"}</span>
                </button>
                <button
                  onClick={() => { setIsSignupOpen(true); setIsMobileMenuOpen(false); }}
                  className="w-full px-3 py-3.5 text-sm font-semibold bg-chrome hover:bg-chrome-hover text-white rounded-xl flex items-center justify-center gap-2 shadow-[0_8px_20px_-10px_rgba(14,27,46,0.6)] transition-all cursor-pointer active:scale-[0.98]"
                >
                  <UserPlus size={16} />
                  <span>{isRtl ? "شريك جديد" : "Sign Up"}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
                <div className="flex items-center gap-3 min-w-0">
                  {realPhoto(currentUser.avatarUrl) ? (
                    <img
                      src={realPhoto(currentUser.avatarUrl)}
                      alt={currentUser.fullName}
                      className="w-9 h-9 rounded-full object-cover border border-gold shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full border border-gold bg-gold text-black font-bold text-sm flex items-center justify-center shrink-0">
                      {currentUser.fullName.charAt(0)}
                    </div>
                  )}
                  <div className="flex flex-col text-left rtl:text-right leading-tight min-w-0">
                    <span className="text-sm font-bold text-ink truncate">{currentUser.fullName}</span>
                    <span className="text-[10px] font-semibold text-gold uppercase tracking-wider truncate">
                      {currentUser.role.replace("_", " ")}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => { handleLogout(); setIsMobileMenuOpen(false); }}
                  className="p-3 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer transition-colors shrink-0"
                  title={isRtl ? "تسجيل الخروج" : "Log Out"}
                >
                  <LogOut size={18} />
                </button>
              </div>
            )}

          </div>
        )}
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 md:px-6 py-8">
        {viewMode === "MARKETPLACE" ? (
          <VisitorExperience
            isRtl={isRtl}
            onLeadSubmitted={handleDatabaseRefresh}
            currentUser={currentUser}
            onLoginTrigger={() => setIsLoginOpen(true)}
            onSignupTrigger={() => setIsSignupOpen(true)}
            externalNavigation={visitorNavRequest}
            onExternalNavigationHandled={() => setVisitorNavRequest(null)}
          />
        ) : (
          <Suspense fallback={<DashboardLoader isRtl={isRtl} />}>
            {renderDashboard()}
          </Suspense>
        )}
      </main>

      {/* Footer */}
      <footer className="bg-chrome text-gray-300 mt-8">
        <PopularSearches isRtl={isRtl} />
        <div className="max-w-7xl mx-auto px-4 md:px-6 py-12 grid grid-cols-2 md:grid-cols-4 gap-8">
          <div className="col-span-2 md:col-span-1 space-y-3">
            <div dir="ltr" className="flex items-center gap-2">
              <span className="font-serif text-lg tracking-[0.2em] text-white font-semibold">NEROU</span>
              <span className="font-serif text-lg tracking-wider text-[#dcc48e] font-bold">FINDER</span>
            </div>
            <p className="text-xs text-gray-400 leading-relaxed">
              {isRtl
                ? "منصة اكتشاف العقارات الفاخرة الأولى في قطر، مدعومة بالذكاء الاصطناعي."
                : "Qatar's premier AI-powered luxury real estate discovery platform."}
            </p>
            <div className="text-[11px] text-gray-400 leading-relaxed space-y-1 pt-1">
              <p className="font-semibold text-gray-300">{isRtl ? COMPANY.nameAr : COMPANY.nameEn}</p>
              <p>{companyCrLabel(isRtl)}</p>
              <p>{isRtl ? COMPANY.addressAr : COMPANY.addressEn}</p>
              <p>
                <a href={COMPANY.googleProfile} target="_blank" rel="noopener noreferrer" className="hover:text-white transition-colors underline-offset-2 hover:underline">
                  {isRtl ? "موقعنا على خرائط جوجل" : "Find us on Google"}
                </a>
              </p>
              <p>
                <a href={`mailto:${COMPANY.email}`} dir="ltr" className="hover:text-white transition-colors underline-offset-2 hover:underline">
                  {COMPANY.email}
                </a>
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <h5 className="text-[10px] font-bold uppercase tracking-widest text-gold">
              {isRtl ? "استكشف" : "Explore"}
            </h5>
            <div className="flex flex-col gap-2 text-xs">
              <button onClick={() => navigateFooter("MARKETPLACE", TransactionType.FOR_SALE)} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "شراء" : "Buy"}
              </button>
              <button onClick={() => navigateFooter("MARKETPLACE", TransactionType.FOR_RENT)} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "إيجار" : "Rent"}
              </button>
              <button onClick={() => navigateFooter("MARKETPLACE", TransactionType.OFF_PLAN)} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "على المخطط" : "Off-Plan"}
              </button>
              <button onClick={() => navigateFooter("PROJECTS")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "المشاريع الكبرى" : "Masterplans"}
              </button>
              <button onClick={() => navigateFooter("MARKETPLACE", undefined, "AGENT")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "تصفح الوكلاء" : "Browse Agents"}
              </button>
              <button onClick={() => navigateFooter("MARKETPLACE", undefined, "AGENCY")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "تصفح المكاتب العقارية" : "Browse Agencies"}
              </button>
              <button onClick={() => navigateFooter("MARKETPLACE", undefined, "DEVELOPER")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "تصفح المطورين" : "Browse Developers"}
              </button>
              <button onClick={() => navigateFooter("AREA_GUIDES")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "أدلة الأحياء" : "Area Guides"}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <h5 className="text-[10px] font-bold uppercase tracking-widest text-gold">
              {isRtl ? "الشركة" : "Company"}
            </h5>
            <div className="flex flex-col gap-2 text-xs">
              <button onClick={() => navigateFooter("CAREERS")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "وظائف" : "Careers"}
              </button>
              <button onClick={() => navigateFooter("PRESS")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "الصحافة" : "Press"}
              </button>
              <button onClick={() => navigateFooter("PARTNERSHIPS")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "شركاؤنا" : "Our Partners"}
              </button>
              <button onClick={() => navigateFooter("LEGAL")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "الوثائق القانونية" : "Legal Policies"}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <h5 className="text-[10px] font-bold uppercase tracking-widest text-gold">
              {isRtl ? "الدعم" : "Support"}
            </h5>
            <div className="flex flex-col gap-2 text-xs">
              <button onClick={() => navigateFooter("HELP_CENTER")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "مركز المساعدة" : "Help Center"}
              </button>
              <button onClick={() => navigateFooter("SUPPORT_TICKETS")} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "تذاكر الدعم" : "Support Desk"}
              </button>
              <button onClick={() => setIsSignupOpen(true)} className="text-left text-gray-400 hover:text-white transition-colors cursor-pointer">
                {isRtl ? "انضم كشريك" : "Become a Partner"}
              </button>
            </div>
            <div className="pt-3 mt-1 border-t border-white/10 space-y-2.5">
              <h5 className="text-[10px] font-bold uppercase tracking-widest text-gold">
                {isRtl ? "حمّل التطبيق" : "Get the app"}
              </h5>
              <p className="text-[11px] text-gray-400">{isRtl ? "مجاني، بضغطة واحدة، دون متجر" : "Free, one tap, no store"}</p>
              <AppBadges isRtl={isRtl} stack onOpenPage={() => navigateFooter("APP_INSTALL")} />
            </div>
          </div>
        </div>

        <div className="border-t border-white/10">
          <div className="max-w-7xl mx-auto px-4 md:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-[10px] text-gray-500">
            <p>© 2026 Nerou Finder. {isRtl ? `جميع الحقوق محفوظة. تشغّلها ${COMPANY.nameAr}.` : `All rights reserved. Operated by ${COMPANY.nameEn}.`}</p>
            <p>{isRtl ? "الدوحة، لوسيل، اللؤلؤة قطر، الخليج الغربي" : "Doha • Lusail • Pearl Qatar • West Bay"}</p>
          </div>
        </div>
      </footer>

      {/* 1. LOGIN MODAL DIALOG */}
      {isLoginOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-surface rounded-xl border border-border w-full max-w-lg overflow-hidden shadow-2xl relative animate-in zoom-in-95 duration-200">

            <button
              onClick={() => { setIsLoginOpen(false); setAuthError(""); }}
              className="absolute top-4 right-4 p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-full border border-white/20 transition-colors cursor-pointer z-10"
            >
              <X size={15} />
            </button>

            <div className="bg-chrome relative overflow-hidden text-center py-8 px-6 space-y-1.5">
              <CinematicSkyline />
              <div className="relative z-10">
                <span className="font-serif text-xl tracking-[0.2em] font-semibold text-white">NEROU</span>
                <span className="font-serif text-xl tracking-wider font-bold text-[#dcc48e] ml-1.5">FINDER</span>
                <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-gold mt-1">
                  {isRtl ? "بوابة الشركاء" : "Partner Portal"}
                </p>
                <p className="text-xs text-gray-400 mt-2">
                  {isRtl ? "سجل دخولك لإدارة محفظتك العقارية والعملاء" : "Access your active agency inventory, leads & workspace"}
                </p>
              </div>
            </div>

            <div className="p-6 md:p-8 space-y-6">

              {/* Error Box */}
              {authError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
                  {authError}
                </div>
              )}

              {/* Real Input form */}
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                {require2fa ? (
                  <div>
                    <label className="block text-[10px] font-bold text-gold uppercase mb-1 tracking-wider">
                      {isRtl ? "رمز التحقق الثنائي (2FA)" : "Two-Factor Verification Code"}
                    </label>
                    <p className="text-[11px] text-ink-muted mb-2">
                      {isRtl 
                        ? "الرجاء إدخال الرمز المكون من 6 أرقام من تطبيق المصادقة الخاص بك."
                        : "Enter the 6-digit verification code from your authenticator application."}
                    </p>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      pattern="[0-9]{6}"
                      value={twoFactorCode}
                      onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, ""))}
                      placeholder="e.g. 123456"
                      className="w-full px-3.5 py-2.5 bg-surface border-2 border-gold focus:outline-none rounded-lg text-center text-lg font-bold tracking-widest text-ink"
                      autoFocus
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        {isRtl ? "البريد الإلكتروني" : "Email Address"}
                      </label>
                      <input
                        type="email"
                        required
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="you@company.com"
                        className="w-full px-3.5 py-2.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        {isRtl ? "كلمة المرور" : "Password"}
                      </label>
                      <PasswordInput
                        isRtl={isRtl}
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={setLoginPassword}
                        placeholder="••••••••"
                        className="w-full px-3.5 py-2.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-sm"
                      />
                      <div className="text-right mt-1.5">
                        <button
                          type="button"
                          onClick={() => { setIsLoginOpen(false); setAuthError(""); setForgotPasswordEmail(loginEmail); setForgotPasswordSent(false); setIsForgotPasswordOpen(true); }}
                          className="text-[11px] text-ink-muted hover:text-gold hover:underline cursor-pointer"
                        >
                          {isRtl ? "نسيت كلمة المرور؟" : "Forgot password?"}
                        </button>
                      </div>
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full py-3 bg-chrome hover:bg-chrome-hover disabled:bg-ink-faint text-white font-bold rounded-lg text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  {authLoading ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    <>
                      <LogIn size={14} />
                      <span>{require2fa ? (isRtl ? "تأكيد وتسجيل الدخول" : "Verify & Log In") : (isRtl ? "دخول البوابة" : "Secure Log In")}</span>
                    </>
                  )}
                </button>
              </form>

              <div className="text-center">
                <button
                  onClick={() => { setIsLoginOpen(false); setIsSignupOpen(true); }}
                  className="text-xs text-gold hover:underline cursor-pointer"
                >
                  {isRtl ? "ليس لديك حساب شريك؟ أنشئ حسابك الآن" : "Don't have a partner account? Create one"}
                </button>
              </div>

            </div>
          </div>
        </div>
      )}

      {/* EMAIL OTP VERIFICATION MODAL - shown when signup/login returns requiresVerification */}
      {requiresEmailVerification && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-surface rounded-xl border border-border w-full max-w-md overflow-hidden shadow-2xl relative animate-in zoom-in-95 duration-200">
            <button
              onClick={() => { setRequiresEmailVerification(false); setOtpVerifyEmail(""); setOtpCode(""); setAuthError(""); }}
              className="absolute top-4 right-4 p-1.5 bg-ink-faint hover:bg-border text-ink rounded-full transition-colors cursor-pointer z-10"
            >
              <X size={15} />
            </button>
            <div className="p-6 md:p-8 space-y-5">
              <div className="text-center space-y-1.5">
                <h3 className="font-serif text-lg font-bold text-ink">
                  {isRtl ? "تحقق من بريدك الإلكتروني" : "Verify your email"}
                </h3>
                <p className="text-xs text-ink-muted">
                  {isRtl
                    ? `أرسلنا رمزاً مكوناً من 6 أرقام إلى ${otpVerifyEmail}`
                    : `We sent a 6-digit code to ${otpVerifyEmail}`}
                </p>
              </div>

              {authError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
                  {authError}
                </div>
              )}

              <form onSubmit={handleVerifyOtpSubmit} className="space-y-4">
                <input
                  type="text"
                  required
                  maxLength={6}
                  pattern="[0-9]{6}"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                  className="w-full px-3.5 py-2.5 bg-surface border-2 border-gold focus:outline-none rounded-lg text-center text-lg font-bold tracking-widest text-ink"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={authLoading || otpCode.length !== 6}
                  className="w-full py-3 bg-chrome hover:bg-chrome-hover disabled:bg-ink-faint text-white font-bold rounded-lg text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  {authLoading ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    <span>{isRtl ? "تأكيد" : "Verify"}</span>
                  )}
                </button>
              </form>

              <div className="text-center">
                <button
                  onClick={handleResendOtp}
                  disabled={otpResendStatus === "sending" || otpResendStatus === "sent"}
                  className="text-xs text-gold hover:underline cursor-pointer disabled:opacity-50 disabled:no-underline"
                >
                  {otpResendStatus === "sent"
                    ? (isRtl ? "تم إرسال رمز جديد" : "New code sent")
                    : (isRtl ? "لم يصلك الرمز؟ إعادة الإرسال" : "Didn't get a code? Resend")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FORGOT PASSWORD MODAL - request a reset link */}
      {isForgotPasswordOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-surface rounded-xl border border-border w-full max-w-md overflow-hidden shadow-2xl relative animate-in zoom-in-95 duration-200">
            <button
              onClick={() => { setIsForgotPasswordOpen(false); setForgotPasswordSent(false); setAuthError(""); }}
              className="absolute top-4 right-4 p-1.5 bg-ink-faint hover:bg-border text-ink rounded-full transition-colors cursor-pointer z-10"
            >
              <X size={15} />
            </button>
            <div className="p-6 md:p-8 space-y-5">
              <div className="text-center space-y-1.5">
                <h3 className="font-serif text-lg font-bold text-ink">
                  {isRtl ? "استعادة كلمة المرور" : "Reset your password"}
                </h3>
                {!forgotPasswordSent && (
                  <p className="text-xs text-ink-muted">
                    {isRtl
                      ? "أدخل بريدك الإلكتروني وسنرسل لك رابط إعادة تعيين كلمة المرور."
                      : "Enter your email and we'll send you a link to reset your password."}
                  </p>
                )}
              </div>

              {authError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
                  {authError}
                </div>
              )}

              {forgotPasswordSent ? (
                <div className="p-4 bg-green-50 border border-green-200 text-green-800 text-xs rounded-lg text-center">
                  {isRtl
                    ? "إذا كان هذا البريد مسجلاً لدينا، فستصلك رسالة تحتوي على رابط إعادة التعيين خلال دقائق."
                    : "If that email is registered, a reset link will arrive shortly."}
                </div>
              ) : (
                <form onSubmit={handleForgotPasswordSubmit} className="space-y-4">
                  <input
                    type="email"
                    required
                    value={forgotPasswordEmail}
                    onChange={(e) => setForgotPasswordEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full px-3.5 py-2.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-sm"
                  />
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3 bg-chrome hover:bg-chrome-hover disabled:bg-ink-faint text-white font-bold rounded-lg text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {authLoading ? (
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    ) : (
                      <span>{isRtl ? "إرسال رابط الاستعادة" : "Send reset link"}</span>
                    )}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* RESET PASSWORD MODAL - opened via ?resetToken= from the emailed link */}
      {resetPasswordToken && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-surface rounded-xl border border-border w-full max-w-md overflow-hidden shadow-2xl relative animate-in zoom-in-95 duration-200">
            <button
              onClick={() => { setResetPasswordToken(""); setResetPasswordDone(false); setAuthError(""); }}
              className="absolute top-4 right-4 p-1.5 bg-ink-faint hover:bg-border text-ink rounded-full transition-colors cursor-pointer z-10"
            >
              <X size={15} />
            </button>
            <div className="p-6 md:p-8 space-y-5">
              <div className="text-center space-y-1.5">
                <h3 className="font-serif text-lg font-bold text-ink">
                  {isRtl ? "تعيين كلمة مرور جديدة" : "Set a new password"}
                </h3>
              </div>

              {authError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
                  {authError}
                </div>
              )}

              {resetPasswordDone ? (
                <div className="space-y-4">
                  <div className="p-4 bg-green-50 border border-green-200 text-green-800 text-xs rounded-lg text-center">
                    {isRtl ? "تم تحديث كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول." : "Your password has been updated. You can now log in."}
                  </div>
                  <button
                    onClick={() => { setResetPasswordToken(""); setResetPasswordDone(false); setResetPasswordValue(""); setResetPasswordConfirm(""); setIsLoginOpen(true); }}
                    className="w-full py-3 bg-chrome hover:bg-chrome-hover text-white font-bold rounded-lg text-xs uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    {isRtl ? "دخول البوابة" : "Log In"}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
                  <PasswordInput
                    required
                    minLength={8}
                    isRtl={isRtl}
                    autoComplete="new-password"
                    value={resetPasswordValue}
                    onChange={setResetPasswordValue}
                    placeholder={isRtl ? "كلمة المرور الجديدة (٨ أحرف على الأقل)" : "New password (min. 8 characters)"}
                    className="w-full px-3.5 py-2.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-sm"
                    autoFocus
                  />
                  <div>
                    <PasswordInput
                      required
                      minLength={8}
                      isRtl={isRtl}
                      autoComplete="new-password"
                      value={resetPasswordConfirm}
                      onChange={setResetPasswordConfirm}
                      placeholder={isRtl ? "أعد كتابة كلمة المرور الجديدة" : "Confirm new password"}
                      hasError={resetPasswordConfirm.length > 0 && resetPasswordConfirm !== resetPasswordValue}
                      className="w-full px-3.5 py-2.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-sm"
                    />
                    {resetPasswordConfirm.length > 0 && resetPasswordConfirm !== resetPasswordValue && (
                      <p className="mt-1 text-[11px] text-danger" role="alert">
                        {isRtl ? "كلمتا المرور غير متطابقتين." : "The passwords do not match."}
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-3 bg-chrome hover:bg-chrome-hover disabled:bg-ink-faint text-white font-bold rounded-lg text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {authLoading ? (
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    ) : (
                      <span>{isRtl ? "تحديث كلمة المرور" : "Update password"}</span>
                    )}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. SIGNUP/REGISTRATION MODAL DIALOG */}
      {isSignupOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-surface rounded-xl border border-border w-full max-w-lg my-8 overflow-hidden shadow-2xl relative animate-in zoom-in-95 duration-200">

            <button
              onClick={() => { setIsSignupOpen(false); setAuthError(""); }}
              className="absolute top-4 right-4 p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-full border border-white/20 transition-colors cursor-pointer z-10"
            >
              <X size={15} />
            </button>

            <div className="bg-chrome relative overflow-hidden text-center py-8 px-6 space-y-1.5">
              <CinematicSkyline />
              <div className="relative z-10">
                <span className="font-serif text-xl tracking-[0.2em] font-semibold text-white">NEROU</span>
                <span className="font-serif text-xl tracking-wider font-bold text-[#dcc48e] ml-1.5">FINDER</span>
                <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-gold mt-1">
                  {isRtl ? "تسجيل الشركاء" : "Partner Registration"}
                </p>
                <p className="text-xs text-gray-400 mt-2">
                  {isRtl ? "انضم لأكبر منظومة عقارية متطورة في قطر والشرق الأوسط" : "Register and launch your agency or developer SaaS channel"}
                </p>
              </div>
            </div>

            <div className="p-6 md:p-8 space-y-6 max-h-[85vh] overflow-y-auto">

              {signupSuccess ? (
                <div className="p-8 text-center space-y-4">
                  <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto border border-emerald-200">
                    <Check size={24} />
                  </div>
                  <h4 className="text-base font-bold text-emerald-800">
                    {isRtl ? "تم تسجيل الحساب بنجاح!" : "Account Registered Successfully!"}
                  </h4>
                  <p className="text-xs text-ink-muted">
                    {isRtl ? "جاري تهيئة لوحة التحكم السحابية المخصصة لك..." : "Provisioning your custom SaaS environment..."}
                  </p>
                </div>
              ) : (
                <>
                  {authError && (
                    <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
                      {authError}
                    </div>
                  )}

                  <form onSubmit={handleSignupSubmit} className="space-y-4">
                    
                    {/* Role selector */}
                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1.5">
                        {isRtl ? "نوع الشراكة / حساب المستفيد" : "Select Partner Account Type"}
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setSignupRole(UserRole.AGENT)}
                          className={`p-2.5 border rounded-lg text-xs font-bold transition-all ${
                            signupRole === UserRole.AGENT
                              ? "border-gold bg-gold/10 text-ink"
                              : "border-border bg-surface text-ink-muted hover:border-gold"
                          }`}
                        >
                          {isRtl ? "وسيط عقاري مستقل" : "Independent Broker / Agent"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSignupRole(UserRole.AGENCY_ADMIN)}
                          className={`p-2.5 border rounded-lg text-xs font-bold transition-all ${
                            signupRole === UserRole.AGENCY_ADMIN
                              ? "border-gold bg-gold/10 text-ink"
                              : "border-border bg-surface text-ink-muted hover:border-gold"
                          }`}
                        >
                          {isRtl ? "مدير شركة تسويق عقاري" : "Agency Office Admin"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSignupRole(UserRole.DEVELOPER_ADMIN)}
                          className={`p-2.5 border rounded-lg text-xs font-bold transition-all col-span-2 ${
                            signupRole === UserRole.DEVELOPER_ADMIN
                              ? "border-gold bg-gold/10 text-ink"
                              : "border-border bg-surface text-ink-muted hover:border-gold"
                          }`}
                        >
                          {isRtl ? "مطور عقاري / مالك مشاريع" : "Property Developer (Project Hub)"}
                        </button>
                      </div>
                    </div>

                    {/* Conditional Organization Name input */}
                    {(signupRole === UserRole.AGENCY_ADMIN || signupRole === UserRole.DEVELOPER_ADMIN) && (
                      <div className="p-3 bg-ink-inverse border border-border rounded-lg space-y-3">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-gold uppercase">
                          <Building2 size={12} />
                          <span>
                            {signupRole === UserRole.DEVELOPER_ADMIN
                              ? (isRtl ? "بيانات المطور" : "Developer Details")
                              : (isRtl ? "بيانات المكتب العقاري" : "Agency Details")}
                          </span>
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-ink-muted mb-1">
                            {isRtl ? "اسم الشركة العقارية / المطور" : "Registered Enterprise Name"} *
                          </label>
                          <input
                            type="text"
                            required
                            value={signupOrgName}
                            onChange={(e) => setSignupOrgName(e.target.value)}
                            placeholder={signupRole === UserRole.DEVELOPER_ADMIN ? "e.g. Doha Sands Developers" : "e.g. Pearl Gates Real Estate"}
                            className="w-full px-3 py-1.5 bg-surface border border-border rounded-lg text-base md:text-xs focus:outline-none focus:border-gold"
                          />
                        </div>
                      </div>
                    )}

                    {/* Standard details */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                          {isRtl ? "الاسم الكامل" : "Full Name"} *
                        </label>
                        <input
                          type="text"
                          required
                          value={signupName}
                          onChange={(e) => setSignupName(e.target.value)}
                          placeholder="Nasser Jassim"
                          className="w-full px-3 py-1.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                          {isRtl ? "رقم الهاتف" : "Phone Number"} *
                        </label>
                        <input
                          type="tel"
                          required
                          value={signupPhone}
                          onChange={(e) => setSignupPhone(e.target.value)}
                          placeholder="+974 5555 6666"
                          className="w-full px-3 py-1.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        {isRtl ? "البريد الإلكتروني" : "Email Address"} *
                      </label>
                      <input
                        type="email"
                        required
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        placeholder="nasser@example.qa"
                        className="w-full px-3 py-1.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        {isRtl ? "كلمة المرور (٨ أحرف على الأقل)" : "Create Password (min. 8 characters)"} *
                      </label>
                      <PasswordInput
                        required
                        minLength={8}
                        isRtl={isRtl}
                        autoComplete="new-password"
                        value={signupPassword}
                        onChange={setSignupPassword}
                        placeholder="••••••••"
                        className="w-full px-3 py-1.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        {isRtl ? "أعد كتابة كلمة المرور" : "Confirm Password"} *
                      </label>
                      <PasswordInput
                        required
                        minLength={8}
                        isRtl={isRtl}
                        autoComplete="new-password"
                        value={signupPasswordConfirm}
                        onChange={setSignupPasswordConfirm}
                        placeholder="••••••••"
                        hasError={signupPasswordConfirm.length > 0 && signupPasswordConfirm !== signupPassword}
                        className="w-full px-3 py-1.5 bg-ink-inverse border border-border focus:border-gold focus:outline-none rounded-lg text-base md:text-xs"
                      />
                      {signupPasswordConfirm.length > 0 && signupPasswordConfirm !== signupPassword && (
                        <p className="mt-1 text-[11px] text-danger" role="alert">
                          {isRtl ? "كلمتا المرور غير متطابقتين." : "The passwords do not match."}
                        </p>
                      )}
                    </div>

                    {/* Sticky footer so the submit button stays reachable on short viewports
                        instead of requiring a scroll to the very bottom of a long form. */}
                    <div className="sticky bottom-0 -mx-6 md:-mx-8 -mb-6 md:-mb-8 px-6 md:px-8 pt-3 pb-6 md:pb-8 bg-surface/95 backdrop-blur-sm border-t border-border">
                      <button
                        type="submit"
                        disabled={authLoading}
                        className="w-full py-2.5 bg-chrome hover:bg-chrome-hover disabled:bg-ink-faint text-white font-bold rounded-lg text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {authLoading ? (
                          <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                        ) : (
                          <>
                            <UserPlus size={14} />
                            <span>{isRtl ? "إنشاء حسابي وتفعيل الشراكة" : "Register and Onboard"}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </>
              )}

              <div className="text-center pt-2">
                <button
                  onClick={() => { setIsSignupOpen(false); setIsLoginOpen(true); }}
                  className="text-xs text-gold hover:underline cursor-pointer"
                >
                  {isRtl ? "لديك حساب شريك بالفعل؟ سجل الدخول" : "Already have a partner account? Log in"}
                </button>
              </div>

            </div>
          </div>
        </div>
      )}

      <CookieConsent isRtl={isRtl} />
      <InstallBar isRtl={isRtl} />
    </div>
  );
}
