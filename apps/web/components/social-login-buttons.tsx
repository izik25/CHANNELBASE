"use client";

import * as React from "react";
import { api, apiUrl } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/provider";

type Provider = "google";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
      <path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.81z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.28 14.29a7.2 7.2 0 0 1 0-4.58v-3.1H1.27a12 12 0 0 0 0 10.78l4.01-3.1z" />
      <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44A11.97 11.97 0 0 0 1.27 6.61l4.01 3.1C6.22 6.88 8.87 4.77 12 4.77z" />
    </svg>
  );
}

const ICONS: Record<Provider, React.ReactNode> = {
  google: <GoogleIcon />,
};

/**
 * "Continue with Google" button. Only providers the API reports as
 * configured are shown, so nothing renders until credentials are set.
 */
export function SocialLoginButtons() {
  const { t } = useI18n();
  const labels: Record<Provider, string> = { google: t.auth.continueWithGoogle };
  const [enabled, setEnabled] = React.useState<Provider[]>([]);
  const [pending, setPending] = React.useState<Provider | null>(null);

  React.useEffect(() => {
    api
      .get<Record<Provider, boolean>>("/auth/providers")
      .then((providers) => setEnabled((["google"] as const).filter((p) => providers[p])))
      .catch(() => setEnabled([]));
  }, []);

  if (enabled.length === 0) return null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        {enabled.map((provider) => (
          <Button
            key={provider}
            type="button"
            variant="outline"
            loading={pending === provider}
            disabled={pending !== null}
            onClick={() => {
              setPending(provider);
              window.location.href = apiUrl(`/auth/${provider}/start`);
            }}
          >
            {pending !== provider && ICONS[provider]}
            {labels[provider]}
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        {t.auth.or}
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}
