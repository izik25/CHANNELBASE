"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SocialLoginButtons } from "@/components/social-login-buttons";
import { LegalNotice } from "@/components/legal";
import { LanguageSwitcher } from "@/components/language-switcher";
import { useAuthProviders } from "@/lib/auth-providers";
import { useI18n } from "@/lib/i18n/provider";

/** The messages apps/api/src/routes/auth.ts redirects here with. */
const KNOWN_OAUTH_ERRORS = new Set([
  "Google sign-in is not configured.",
  "Sign-in was cancelled.",
  "Sign-in session expired. Please try again.",
  "Sign-in failed. Please try again.",
  "Your Google account has no verified email address.",
  "This account has been closed.",
]);

export default function LoginPage() {
  const providers = useAuthProviders();
  const { login } = useAuth();
  const { t, errorMessage } = useI18n();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Google sign-in failures come back as ?oauth_error=<message>. Anyone can craft that link, so only
  // the API's own messages are shown verbatim; anything else would let a phishing link put its
  // own text on our sign-in page.
  useEffect(() => {
    const oauthError = new URLSearchParams(window.location.search).get("oauth_error");
    if (oauthError) setError(KNOWN_OAUTH_ERRORS.has(oauthError) ? oauthError : "Sign-in failed. Please try again.");
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? errorMessage(err) : t.common.somethingWrong);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-gradient-hero px-4">
      <LanguageSwitcher className="absolute end-4 top-4" />
      <Card className="w-full max-w-sm animate-fade-in">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Sparkles className="h-5 w-5" />
          </div>
          <CardTitle className="text-xl">{t.auth.welcomeBack}</CardTitle>
          <CardDescription>{t.auth.loginDesc}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <SocialLoginButtons />
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="email">{t.auth.email}</Label>
              <Input id="email" type="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t.auth.emailPlaceholder} />
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="password">{t.auth.password}</Label>
                {providers?.passwordReset && (
                  <Link href="/forgot-password" className="text-xs font-medium text-primary hover:underline">
                    {t.auth.forgotLink}
                  </Link>
                )}
              </div>
              <Input id="password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" loading={loading} className="mt-1">
              {t.common.signIn}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              {t.auth.newHere}{" "}
              <Link href="/register" className="font-medium text-primary hover:underline">
                {t.auth.createAnAccount}
              </Link>
            </p>
          </form>
          <LegalNotice className="border-t pt-4" />
        </CardContent>
      </Card>
    </div>
  );
}
