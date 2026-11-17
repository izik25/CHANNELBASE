"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Check, Copy, Download, ExternalLink, Loader2, RefreshCw, X, Youtube } from "lucide-react";
import { api, ApiError, authenticatedApiUrl } from "@/lib/api-client";
import { useApiData } from "@/lib/hooks";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/provider";

interface YouTubeAccount {
  id: string;
  status: "pending" | "connected";
  mock: boolean;
  channelName: string | null;
  url: string | null;
  studioUrl: string | null;
}

interface YouTubeState {
  configured: boolean;
  createChannelUrl: string;
  account: YouTubeAccount | null;
}

interface SetupStep {
  key: "description" | "keywords" | "banner" | "watermark" | "audience";
  ok: boolean;
  error?: string;
}

interface ChannelDetail {
  channel: { name: string; avatarUrl: string | null };
}

const POLL_MS = 5000;
/** How long the page waits for a new YouTube channel before offering to reconnect another account. */
const STUCK_AFTER_MS = 30_000;

export default function ChannelYouTubePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const search = useSearchParams();
  const { toast } = useToast();
  const i18n = useI18n();
  const { t, f } = i18n;
  const y = t.youtube;
  const { data, loading, reload } = useApiData<YouTubeState>(`/channels/${params.id}/youtube`);
  const { data: detail } = useApiData<ChannelDetail>(`/channels/${params.id}`);
  const [setup, setSetup] = useState<SetupStep[] | null>(null);
  const [ytTitle, setYtTitle] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const autoApplied = useRef(false);

  const onboarding = search.get("onboarding") === "1";
  const error = search.get("error");
  const account = data?.account ?? null;
  const channelName = detail?.channel.name ?? "";

  const sync = useCallback(
    async (apply: boolean) => {
      setSyncing(true);
      try {
        const result = await api.post<{ account: YouTubeAccount; ytTitle: string | null; setup: SetupStep[] }>(`/channels/${params.id}/youtube/sync`, { apply });
        if (result.ytTitle) setYtTitle(result.ytTitle);
        if (result.setup.length) setSetup(result.setup);
        if (result.account.status !== account?.status) reload();
      } catch (err) {
        if (apply) toast({ title: y.updateFailed, description: err instanceof ApiError ? i18n.errorMessage(err) : undefined, variant: "destructive" });
      } finally {
        setSyncing(false);
      }
    },
    // i18n is read only when a sync fails; leaving it out keeps a language switch from restarting polling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [params.id, account?.status, reload, toast],
  );

  // Right after connecting: push the branding once.
  useEffect(() => {
    if (account?.status === "connected" && !account.mock && search.get("connected") === "1" && !autoApplied.current) {
      autoApplied.current = true;
      void sync(true);
      // Drop ?connected=1 so a reload or coming back to this page doesn't push the branding to
      // YouTube all over again.
      router.replace(`/channels/${params.id}/youtube`, { scroll: false });
    }
  }, [account, search, sync, router, params.id]);

  // Waiting for the user to create their YouTube channel: check every few seconds and on return to the tab.
  useEffect(() => {
    if (account?.status !== "pending") return;
    const timer = setInterval(() => void sync(false), POLL_MS);
    const onFocus = () => void sync(false);
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [account?.status, sync]);

  // Still pending after a while usually means the channel was made under another Google
  // identity (another signed-in account, or a Brand Account) — offer to reconnect and pick it.
  const [waitedLong, setWaitedLong] = useState(false);
  useEffect(() => {
    if (account?.status !== "pending") return;
    const timer = setTimeout(() => setWaitedLong(true), STUCK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [account?.status]);

  const connect = () => {
    window.location.href = authenticatedApiUrl(`/channels/${params.id}/youtube/connect`);
  };

  async function disconnect() {
    if (!account || !window.confirm(y.disconnectConfirm)) return;
    await api.delete(`/platform-accounts/${account.id}`);
    setSetup(null);
    reload();
  }

  if (loading || !data) return <Skeleton className="h-72 max-w-2xl" />;

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      {error && <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}

      {!account && (
        <Card className="animate-fade-in">
          <CardContent className="flex flex-col items-center gap-5 py-10 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10">
              <Youtube className="h-7 w-7 text-red-500" />
            </div>
            <div>
              <h2 className="text-2xl font-bold tracking-tight">{f(y.putOn, { name: channelName || y.yourChannel })}</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{y.intro}</p>
            </div>
            <Button size="lg" className="px-8" onClick={connect}>
              <Youtube className="h-4 w-4" />
              {y.connect}
            </Button>
            {!data.configured && <p className="text-xs text-muted-foreground">{y.notConfigured}</p>}
            {onboarding && (
              <Link href={`/channels/${params.id}`} className="text-sm text-muted-foreground hover:text-foreground">
                {y.skip}
              </Link>
            )}
          </CardContent>
        </Card>
      )}

      {account?.status === "pending" && (
        <Card className="animate-fade-in">
          <CardContent className="flex flex-col gap-6 py-8">
            <div className="text-center">
              <h2 className="text-2xl font-bold tracking-tight">{y.pendingTitle}</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{y.pendingDesc}</p>
            </div>
            <ol className="flex flex-col gap-4">
              <Instruction n={1} title={y.step1}>
                <p className="text-xs text-muted-foreground">{y.step1Hint}</p>
                <Button className="w-fit" onClick={() => window.open(data.createChannelUrl, "_blank", "noopener")}>
                  <ExternalLink className="h-4 w-4" />
                  {y.openYoutube}
                </Button>
              </Instruction>
              <Instruction n={2} title={y.step2}>
                <CopyField value={channelName} />
              </Instruction>
              <Instruction n={3} title={y.step3} />
            </ol>
            <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {y.waiting}
            </div>
            {waitedLong && (
              <div className="animate-fade-in rounded-lg border border-accent/40 bg-accent/5 p-4 text-sm">
                <p className="font-medium">{y.stuckTitle}</p>
                <p className="mt-1 text-muted-foreground">{y.stuckDesc}</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={connect}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  {y.reconnect}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {account?.status === "connected" && (
        <>
          <Card className="animate-fade-in">
            <CardContent className="flex flex-col gap-5 pt-6">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10">
                  <Youtube className="h-6 w-6 text-red-500" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{ytTitle ?? account.channelName ?? y.ytChannel}</p>
                  <p className="text-sm text-muted-foreground">{account.mock ? y.simulated : y.connected}</p>
                </div>
                {account.url && (
                  <Button variant="outline" size="sm" onClick={() => window.open(account.url!, "_blank", "noopener")}>
                    <ExternalLink className="h-3.5 w-3.5" />
                    {t.common.view}
                  </Button>
                )}
              </div>

              {!account.mock && (
                <div className="flex flex-col gap-2.5 border-t pt-5">
                  <p className="text-sm font-medium">{y.setupAuto}</p>
                  {setup === null ? (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                      {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      {syncing ? y.settingUp : y.brandingApplied}
                    </p>
                  ) : (
                    setup.map((s) => (
                      <div key={s.key} className="flex items-start gap-3 text-sm">
                        <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full", s.ok ? "bg-primary text-primary-foreground" : "bg-destructive/15 text-destructive")}>
                          {s.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                        </span>
                        <span>
                          {y.steps[s.key]}
                          {s.error && <span className="block text-xs text-muted-foreground">{s.error}</span>}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {!account.mock && (
            <Card>
              <CardContent className="flex flex-col gap-4 pt-6">
                <div>
                  <p className="text-sm font-medium">{y.twoThings}</p>
                  <p className="text-sm text-muted-foreground">{y.twoThingsDesc}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {detail?.channel.avatarUrl && (
                    <a
                      href={detail.channel.avatarUrl}
                      download={`${channelName || "logo"}.png`}
                      className="inline-flex h-8 items-center gap-2 rounded-md border border-input px-3 text-xs font-medium transition-colors hover:bg-secondary"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {y.downloadLogo}
                    </a>
                  )}
                  {(ytTitle ?? account.channelName) !== channelName && <CopyField value={channelName} />}
                  {account.studioUrl && (
                    <Button size="sm" onClick={() => window.open(account.studioUrl!, "_blank", "noopener")}>
                      <ExternalLink className="h-3.5 w-3.5" />
                      {y.openStudio}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-2">
              {!account.mock && (
                <Button variant="outline" size="sm" onClick={() => sync(true)} loading={syncing}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  {y.applyAgain}
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={disconnect}>
                {y.disconnect}
              </Button>
            </div>
            <Link
              href={`/channels/${params.id}`}
              className="inline-flex h-8 items-center gap-2 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
            >
              {y.goToChannel}
              <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

function Instruction({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-4">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{n}</span>
      <div className="flex flex-1 flex-col gap-2 pt-0.5">
        <p className="text-sm font-medium">{title}</p>
        {children}
      </div>
    </li>
  );
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="flex w-fit items-center gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-1.5 text-sm font-medium transition-colors hover:bg-secondary"
    >
      {value}
      {copied ? <Check className="h-3.5 w-3.5 text-primary" /> : <Copy className="h-3.5 w-3.5 text-muted-foreground" />}
    </button>
  );
}
