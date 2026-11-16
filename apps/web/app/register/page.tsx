"use client";

import { useState } from "react";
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
import { useI18n } from "@/lib/i18n/provider";
import { savePendingIntent } from "@/lib/pending-intent";

export default function RegisterPage() {
  const { register } = useAuth();
  const { t, errorMessage } = useI18n();
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await register(email, password, name || undefined);
      savePendingIntent({}); // the dashboard opens the plans for new accounts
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
          <CardTitle className="text-xl">{t.auth.createTitle}</CardTitle>
          <CardDescription>{t.auth.registerDesc}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <SocialLoginButtons />
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">{t.auth.name}</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.auth.namePlaceholder} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="email">{t.auth.email}</Label>
              <Input id="email" type="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t.auth.emailPlaceholder} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="password">{t.auth.password}</Label>
              <Input id="password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t.auth.passwordMin} />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" loading={loading} className="mt-1">
              {t.auth.createAccount}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              {t.auth.haveAccount}{" "}
              <Link href="/login" className="font-medium text-primary hover:underline">
                {t.common.signIn}
              </Link>
            </p>
          </form>
          <LegalNotice className="border-t pt-4" />
        </CardContent>
      </Card>
    </div>
  );
}
