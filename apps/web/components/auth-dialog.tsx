"use client";

import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { ApiError } from "@/lib/api-client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { SocialLoginButtons } from "@/components/social-login-buttons";
import { LegalNotice } from "@/components/legal";
import { useI18n } from "@/lib/i18n/provider";
import { useAuthProviders } from "@/lib/auth-providers";
import Link from "next/link";

export type AuthMode = "register" | "login";

/** Sign-up / sign-in popup for visitors who try to do something on the landing page. */
export function AuthDialog({
  open,
  onOpenChange,
  initialMode = "register",
  onAuthenticated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMode?: AuthMode;
  onAuthenticated: () => void;
}) {
  const { login, register } = useAuth();
  const { t, errorMessage } = useI18n();
  const a = t.auth;
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const providers = useAuthProviders();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError(null);
    }
  }, [open, initialMode]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "register") await register(email, password, name || undefined);
      else await login(email, password);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof ApiError ? errorMessage(err) : t.common.somethingWrong);
    } finally {
      setLoading(false);
    }
  }

  const isRegister = mode === "register";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-sm overflow-y-auto">
        <DialogHeader className="items-center text-center">
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Sparkles className="h-5 w-5" />
          </div>
          <DialogTitle className="text-xl font-semibold">{isRegister ? a.createTitle : a.welcomeBack}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {isRegister ? a.dialogRegisterDesc : a.dialogLoginDesc}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <SocialLoginButtons />
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            {isRegister && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="auth-name">{a.name}</Label>
                <Input id="auth-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={a.namePlaceholder} />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="auth-email">{a.email}</Label>
              <Input id="auth-email" type="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={a.emailPlaceholder} />
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="auth-password">{a.password}</Label>
                {!isRegister && providers?.passwordReset && (
                  <Link href="/forgot-password" className="text-xs font-medium text-primary hover:underline">
                    {a.forgotLink}
                  </Link>
                )}
              </div>
              <Input
                id="auth-password"
                type="password"
                required
                minLength={isRegister ? 8 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isRegister ? a.passwordMin : "••••••••"}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" loading={loading} className="mt-1">
              {isRegister ? a.createAccount : t.common.signIn}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              {isRegister ? a.haveAccount : a.newHere}{" "}
              <button
                type="button"
                className="font-medium text-primary hover:underline"
                onClick={() => {
                  setMode(isRegister ? "login" : "register");
                  setError(null);
                }}
              >
                {isRegister ? t.common.signIn : a.createAnAccount}
              </button>
            </p>
          </form>
          <LegalNotice className="border-t pt-4" />
        </div>
      </DialogContent>
    </Dialog>
  );
}
