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
  const [mode, setMode] = useState<AuthMode>(initialMode);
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
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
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
          <DialogTitle className="text-xl font-semibold">{isRegister ? "Create your account" : "Welcome back"}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {isRegister ? "Free to sign up. Your channel idea is saved and waiting." : "Sign in to keep building your channel."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <SocialLoginButtons />
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            {isRegister && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="auth-name">Name</Label>
                <Input id="auth-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ada Lovelace" />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="auth-email">Email</Label>
              <Input id="auth-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="auth-password">Password</Label>
              <Input
                id="auth-password"
                type="password"
                required
                minLength={isRegister ? 8 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isRegister ? "At least 8 characters" : "••••••••"}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" loading={loading} className="mt-1">
              {isRegister ? "Create account" : "Sign in"}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              {isRegister ? "Already have an account? " : "New here? "}
              <button
                type="button"
                className="font-medium text-primary hover:underline"
                onClick={() => {
                  setMode(isRegister ? "login" : "register");
                  setError(null);
                }}
              >
                {isRegister ? "Sign in" : "Create an account"}
              </button>
            </p>
          </form>
          <LegalNotice className="border-t pt-4" />
        </div>
      </DialogContent>
    </Dialog>
  );
}
