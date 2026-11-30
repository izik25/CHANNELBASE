"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, ImageUp, Lightbulb, MessagesSquare, Palette, RefreshCw, Rocket, Sparkles, Type, Wand2, Youtube } from "lucide-react";
import type { ChannelBrief } from "@channelbase/shared";
import { api, ApiError, openEventStream } from "@/lib/api-client";
import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ProductionTimer } from "@/components/production-timer";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { isPlanRequiredError, PlansDialog } from "@/components/plans-dialog";
import { ChannelInterview, sessionFromBrief, type InterviewSession } from "@/components/channel-interview";

const STEPS = [
  { key: "idea", icon: Lightbulb },
  { key: "brief", icon: MessagesSquare },
  { key: "name", icon: Type },
  { key: "logo", icon: Palette },
  { key: "build", icon: Rocket },
  { key: "youtube", icon: Youtube },
] as const;

type Step = (typeof STEPS)[number]["key"];

/** Mirrors CHANNEL_BUILD_STAGES in @channelbase/shared (minus the final CHANNEL_READY). Labels live in the dictionary. */
const BUILD_STAGES = [
  "UNDERSTANDING_CONCEPT",
  "BUILDING_AUDIENCE",
  "CREATING_BRAND",
  "CREATING_CHARACTERS",
  "PLANNING_CONTENT",
  "PREPARING_FIRST_EPISODES",
] as const;

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Mirrors MAX_LOGO_DRAFTS_PER_CHANNEL in the API. */
const LOGO_DRAFTS = 3;

interface NameSuggestion {
  name: string;
  tagline: string;
}

interface BuildState {
  stage: string;
  label: string;
  progress: number;
  status: "IN_PROGRESS" | "COMPLETED" | "FAILED";
  error?: string;
  /** From the API's stream while building, for the ticking clock. */
  startedAt?: string;
  estimatedEndAt?: string;
}

/** A draft channel to pick the wizard back up from (e.g. clicked from the dashboard list). */
export interface WizardResume {
  channelId: string;
  prompt: string;
  name: string;
  tagline: string | null;
  logoUrl: string | null;
  building: boolean;
  /** The interview answers saved with the draft. */
  brief?: ChannelBrief | null;
}

export function ChannelWizard({
  resume,
  onExit,
  initialPrompt,
  autoStart,
  onGuestContinue,
  onPromptChange,
  promptFieldId,
}: {
  resume?: WizardResume | null;
  onExit?: () => void;
  /** Prefills the idea, e.g. the one a visitor typed on the landing page before signing up. */
  initialPrompt?: string;
  /** Jump straight to name suggestions for `initialPrompt` on mount. */
  autoStart?: boolean;
  /** Set for signed-out visitors: called instead of moving past the idea step. */
  onGuestContinue?: (prompt: string) => void;
  /** Reports every edit of the idea (the landing page header's "Get started" uses it). */
  onPromptChange?: (prompt: string) => void;
  /** id for the idea textarea, so other buttons on the page can focus it. */
  promptFieldId?: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const i18n = useI18n();
  const { t, f, p } = i18n;
  const w = t.wizard;
  /** The API's message for API errors (translated when we know the code), else our own fallback. */
  const errorMessage = (err: unknown, fallback: string) => (err instanceof ApiError ? i18n.errorMessage(err, fallback) : fallback);

  const [step, setStep] = useState<Step>(resume ? (resume.building ? "build" : "logo") : "idea");
  const [prompt, setPrompt] = useState(resume?.prompt ?? initialPrompt ?? "");
  const [channelId, setChannelId] = useState<string | null>(resume?.channelId ?? null);
  const [savedPrompt, setSavedPrompt] = useState(resume?.prompt ?? "");

  // The interview: kept here so going back and forth doesn't lose the conversation.
  const [interview, setInterview] = useState<InterviewSession | null>(() =>
    resume?.brief ? sessionFromBrief(resume.prompt, resume.brief, w.interview.fallbackSummary) : null,
  );
  const [brief, setBrief] = useState<ChannelBrief | null>(resume?.brief ?? null);

  const [suggestions, setSuggestions] = useState<NameSuggestion[] | null>(null);
  const [seenNames, setSeenNames] = useState<string[]>([]);
  const [loadingNames, setLoadingNames] = useState(false);
  const [name, setName] = useState(resume?.name ?? "");
  const [tagline, setTagline] = useState(resume?.tagline ?? "");
  const [savingName, setSavingName] = useState(false);

  const [logoUrl, setLogoUrl] = useState<string | null>(resume?.logoUrl ?? null);
  const [logoBusy, setLogoBusy] = useState<"generating" | "uploading" | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [draftsLeft, setDraftsLeft] = useState<number>(LOGO_DRAFTS);
  const fileInput = useRef<HTMLInputElement>(null);

  const [build, setBuild] = useState<BuildState | null>(null);
  const closeStream = useRef<(() => void) | null>(null);

  useEffect(() => () => closeStream.current?.(), []);

  // A resumed draft may have used some of its logo designs already.
  useEffect(() => {
    if (resume) refreshDraftsLeft(resume.channelId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function refreshDraftsLeft(id: string) {
    api
      .get<{ draftsLeft: number }>(`/channels/${id}/logo`)
      .then((r) => setDraftsLeft(r.draftsLeft))
      .catch(() => undefined);
  }

  // Picking up a draft that is already building: just watch it.
  useEffect(() => {
    if (resume?.building) watchBuild(resume.channelId);
    else if (autoStart && !resume) goToInterview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** `preselect` picks the first idea; off for "More ideas" and when a name is already chosen. */
  async function loadNames(exclude: string[], preselect = exclude.length === 0) {
    setLoadingNames(true);
    try {
      const { suggestions: next } = await api.post<{ suggestions: NameSuggestion[] }>("/channels/name-suggestions", { prompt, exclude });
      setSuggestions(next);
      setSeenNames([...exclude, ...next.map((s) => s.name)]);
      if (next[0] && preselect) {
        setName(next[0].name);
        setTagline(next[0].tagline);
      }
    } catch (err) {
      toast({ title: w.namesFailedTitle, description: errorMessage(err, w.namesFailedDesc), variant: "destructive" });
      setSuggestions((current) => current ?? []);
    } finally {
      setLoadingNames(false);
    }
  }

  /** From the idea to the interview; a changed idea starts a new conversation. */
  function goToInterview() {
    if (prompt.trim().length < 10) {
      toast({ title: w.tooShortTitle, description: w.tooShortDesc, variant: "destructive" });
      return;
    }
    if (onGuestContinue) return onGuestContinue(prompt.trim());
    if (interview && interview.prompt !== prompt) {
      setInterview(null);
      setBrief(null);
    }
    setStep("brief");
  }

  /** From the interview to the name ideas. */
  function goToName(nextBrief: ChannelBrief | null) {
    setBrief(nextBrief);
    setStep("name");
    // A changed idea deserves fresh names; going back and forth on the same idea keeps the list.
    if (!suggestions || prompt !== savedPrompt) {
      setSuggestions(null);
      void loadNames([]);
    }
  }

  async function confirmName() {
    if (name.trim().length < 2) {
      toast({ title: w.pickNameTitle, description: w.pickNameDesc, variant: "destructive" });
      return;
    }
    setSavingName(true);
    try {
      const body = { prompt, name: name.trim(), tagline: tagline.trim() || null, brief };
      let id = channelId;
      if (id) {
        await api.patch(`/channels/${id}`, body);
        refreshDraftsLeft(id);
      } else {
        const { channel } = await api.post<{ channel: { id: string } }>("/channels", body);
        id = channel.id;
        setChannelId(id);
      }
      setSavedPrompt(prompt);
      setStep("logo");
    } catch (err) {
      toast({ title: w.saveNameFailed, description: errorMessage(err, t.common.pleaseTryAgain), variant: "destructive" });
    } finally {
      setSavingName(false);
    }
  }

  async function generateLogo(id = channelId) {
    if (!id) return;
    setLogoBusy("generating");
    setLogoError(null);
    try {
      const { logo, draftsLeft: left } = await api.post<{ logo: { url: string }; draftsLeft: number }>(`/channels/${id}/logo/generate`);
      setLogoUrl(logo.url);
      setDraftsLeft(left);
    } catch (err) {
      setLogoError(errorMessage(err, w.logoGenerateFailed));
    } finally {
      setLogoBusy(null);
    }
  }

  async function uploadLogo(file: File) {
    if (!channelId) return;
    if (!file.type.startsWith("image/")) return setLogoError(w.logoBadType);
    if (file.size > MAX_UPLOAD_BYTES) return setLogoError(w.logoTooBig);
    setLogoBusy("uploading");
    setLogoError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const { logo } = await api.post<{ logo: { url: string } }>(`/channels/${channelId}/logo`, { dataUrl });
      setLogoUrl(logo.url);
    } catch (err) {
      setLogoError(errorMessage(err, w.uploadFailed));
    } finally {
      setLogoBusy(null);
    }
  }

  function watchBuild(id: string) {
    closeStream.current?.();
    closeStream.current = openEventStream(`/channels/${id}/build-status`, (data) => {
      const event = JSON.parse(data) as BuildState;
      // Not every event carries the timing; keep the last one we had.
      setBuild((prev) => ({ ...event, startedAt: event.startedAt ?? prev?.startedAt, estimatedEndAt: event.estimatedEndAt ?? prev?.estimatedEndAt }));
      if (event.status === "COMPLETED" && event.stage === "CHANNEL_READY") {
        closeStream.current?.();
        setTimeout(() => router.push(`/channels/${id}/youtube?onboarding=1`), 900);
      }
      if (event.status === "FAILED") closeStream.current?.();
    });
  }

  // Set when the build needs a plan first (more channels than the free one); it retries once bought.
  const [buildPaywall, setBuildPaywall] = useState<string | null>(null);

  async function startBuild() {
    if (!channelId) return;
    setStep("build");
    setBuild({ stage: "UNDERSTANDING_CONCEPT", label: w.stages.UNDERSTANDING_CONCEPT, progress: 3, status: "IN_PROGRESS", startedAt: new Date().toISOString() });
    try {
      await api.post(`/channels/${channelId}/build`);
      watchBuild(channelId);
    } catch (err) {
      if (isPlanRequiredError(err)) setBuildPaywall(i18n.errorMessage(err));
      setBuild({ stage: "UNDERSTANDING_CONCEPT", label: w.buildStartFailed, progress: 0, status: "FAILED", error: errorMessage(err, t.common.pleaseTryAgain) });
    }
  }

  const stepIndex = STEPS.findIndex((s) => s.key === step);

  return (
    <div className="mx-auto max-w-3xl">
      <PlansDialog open={buildPaywall !== null} onOpenChange={(open) => !open && setBuildPaywall(null)} reason={buildPaywall ?? undefined} onSubscribed={startBuild} />
      <Stepper current={stepIndex} />

      {step === "idea" && (
        <section key="idea" className="animate-fade-in">
          {/* On the landing page the hero owns the page's <h1>; the prompt is a sub-heading there. */}
          <StepHeading title={w.ideaTitle} subtitle={w.ideaSubtitle} as={onGuestContinue ? "h2" : "h1"} />
          <Card>
            <CardContent className="flex flex-col gap-4 pt-6">
              <Textarea
                id={promptFieldId}
                aria-label={w.ideaTitle}
                autoFocus={!onGuestContinue}
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  onPromptChange?.(e.target.value);
                }}
                placeholder={w.ideaPlaceholder}
                className="min-h-32 text-base"
              />
              <div className="flex flex-wrap gap-2">
                {w.examples.map((example) => (
                  <button
                    key={example}
                    onClick={() => {
                      setPrompt(example);
                      onPromptChange?.(example);
                    }}
                    className="rounded-full border border-border bg-secondary/50 px-3 py-1.5 text-start text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    {example.length > 70 ? `${example.slice(0, 70)}...` : example}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-3">
                {onExit ? (
                  <Button variant="ghost" onClick={onExit}>
                    {t.common.cancel}
                  </Button>
                ) : (
                  <span />
                )}
                <Button size="lg" onClick={goToInterview} className="px-8">
                  <Sparkles className="h-4 w-4" />
                  {onGuestContinue ? t.landing.heroCta : w.suggestNames}
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      {step === "brief" && (
        <section key="brief" className="animate-fade-in">
          <StepHeading title={w.interviewTitle} subtitle={w.interviewSubtitle} />
          <ChannelInterview prompt={prompt} initialSession={interview} onSessionChange={setInterview} onDone={goToName} onBack={() => setStep("idea")} />
        </section>
      )}

      {step === "name" && (
        <section key="name" className="animate-fade-in">
          <StepHeading title={w.nameTitle} subtitle={w.nameSubtitle} />
          <Card>
            <CardContent className="flex flex-col gap-5 pt-6">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {loadingNames || suggestions === null
                  ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[74px] rounded-xl" />)
                  : suggestions.map((s) => {
                      const selected = s.name === name;
                      return (
                        <button
                          key={s.name}
                          onClick={() => {
                            setName(s.name);
                            setTagline(s.tagline);
                          }}
                          className={cn(
                            "relative flex flex-col items-start gap-1 rounded-xl border p-4 text-start transition-all",
                            selected ? "border-primary bg-primary/5 ring-2 ring-primary/30" : "border-border hover:border-primary/40 hover:bg-secondary/40",
                          )}
                        >
                          <span className="pe-6 font-semibold">{s.name}</span>
                          <span className="text-xs text-muted-foreground">{s.tagline}</span>
                          {selected && (
                            <span className="absolute end-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </button>
                      );
                    })}
              </div>
              <Button variant="outline" size="sm" className="self-center" onClick={() => loadNames(seenNames)} loading={loadingNames}>
                <RefreshCw className="h-3.5 w-3.5" />
                {w.moreIdeas}
              </Button>

              <div className="grid grid-cols-1 gap-4 border-t pt-5 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="channel-name">{w.channelName}</Label>
                  <Input id="channel-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={w.channelNamePlaceholder} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="channel-tagline">{w.tagline}</Label>
                  <Input id="channel-tagline" value={tagline} maxLength={90} onChange={(e) => setTagline(e.target.value)} placeholder={w.taglinePlaceholder} />
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <Button variant="ghost" onClick={() => setStep("brief")}>
                  <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                  {t.common.back}
                </Button>
                <Button size="lg" onClick={confirmName} loading={savingName} className="px-8">
                  {t.common.continue}
                  <ArrowRight className="h-4 w-4 rtl:rotate-180" />
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      {step === "logo" && (
        <section key="logo" className="animate-fade-in">
          <StepHeading
            title={w.logoTitle}
            subtitle={f(logoUrl || logoBusy ? w.logoSubtitleHas : w.logoSubtitleNone, { name: name || w.yourChannel })}
          />
          <Card>
            <CardContent className="flex flex-col items-center gap-6 pt-8">
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void uploadLogo(file);
                }}
              />
              {!logoUrl && !logoBusy ? (
                <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    onClick={() => generateLogo()}
                    disabled={draftsLeft === 0}
                    className="flex flex-col items-center gap-3 rounded-xl border border-border p-6 text-center transition-all hover:border-primary/50 hover:bg-primary/5 disabled:pointer-events-none disabled:opacity-50"
                  >
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <Wand2 className="h-6 w-6" />
                    </span>
                    <span className="font-semibold">{w.aiTitle}</span>
                    <span className="text-xs text-muted-foreground">{p(w.aiText, LOGO_DRAFTS - 1, { name })}</span>
                  </button>
                  <button
                    onClick={() => fileInput.current?.click()}
                    className="flex flex-col items-center gap-3 rounded-xl border border-border p-6 text-center transition-all hover:border-primary/50 hover:bg-primary/5"
                  >
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-foreground">
                      <ImageUp className="h-6 w-6" />
                    </span>
                    <span className="font-semibold">{w.uploadTitle}</span>
                    <span className="text-xs text-muted-foreground">{w.uploadText}</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-end gap-6">
                    <LogoPreview url={logoUrl} busy={logoBusy} className="h-44 w-44 rounded-3xl" />
                    <div className="hidden flex-col items-center gap-2 sm:flex">
                      <LogoPreview url={logoUrl} busy={logoBusy} className="h-16 w-16 rounded-full" />
                      <span className="text-[11px] text-muted-foreground">{w.asAvatar}</span>
                    </div>
                  </div>
                  <div className="text-center">
                    <p className="text-lg font-semibold">{name}</p>
                    {tagline && <p className="text-sm text-muted-foreground">{tagline}</p>}
                  </div>
                  {logoBusy && (
                    <p className="text-sm text-muted-foreground animate-pulse-soft">
                      {logoBusy === "generating" ? f(w.designing, { name }) : w.uploading}
                    </p>
                  )}
                  <div className="flex flex-wrap justify-center gap-3">
                    <Button variant="outline" onClick={() => generateLogo()} disabled={!!logoBusy || draftsLeft === 0}>
                      <RefreshCw className="h-4 w-4" />
                      {p(w.designAnother, draftsLeft)}
                    </Button>
                    <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={!!logoBusy}>
                      <ImageUp className="h-4 w-4" />
                      {w.uploadTitle}
                    </Button>
                  </div>
                  {draftsLeft === 0 && !logoBusy && <p className="text-xs text-muted-foreground">{f(w.allUsed, { n: LOGO_DRAFTS })}</p>}
                </>
              )}
              {logoError && <p className="max-w-md text-center text-sm text-destructive">{logoError}</p>}
              <div className="flex w-full items-center justify-between gap-3 border-t pt-5">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setStep("name");
                    // A resumed draft arrives here without the name ideas it was picked from.
                    if (!suggestions) void loadNames([], false);
                  }}
                  disabled={!!logoBusy}
                >
                  <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                  {t.common.back}
                </Button>
                <Button size="lg" onClick={startBuild} disabled={!!logoBusy} className="px-8">
                  <Rocket className="h-4 w-4" />
                  {w.buildMyChannel}
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      {step === "build" && (
        <section key="build" className="animate-fade-in">
          <StepHeading title={f(w.buildTitle, { name })} subtitle={w.buildSubtitle} />
          <Card>
            <CardContent className="flex flex-col items-center gap-6 py-8">
              <LogoPreview url={logoUrl} busy={null} className="h-20 w-20 rounded-2xl" />
              <div className="w-full max-w-sm">
                <Progress value={build?.progress ?? 0} />
                <p className="mt-2 text-center text-xs text-muted-foreground">{build?.progress ?? 0}%</p>
                {build?.status === "IN_PROGRESS" && <ProductionTimer startedAt={build.startedAt} estimatedEndAt={build.estimatedEndAt} className="mt-1" />}
              </div>
              <ul className="flex w-full max-w-sm flex-col gap-2.5">
                {BUILD_STAGES.map((stage, i) => {
                  const currentIndex = build?.status === "COMPLETED" && build.stage === "CHANNEL_READY" ? BUILD_STAGES.length : BUILD_STAGES.findIndex((key) => key === build?.stage);
                  const stageDone = i < currentIndex || (i === currentIndex && build?.status === "COMPLETED");
                  const active = i === currentIndex && build?.status === "IN_PROGRESS";
                  return (
                    <li key={stage} className={cn("flex items-center gap-3 text-sm transition-colors", stageDone ? "text-foreground" : active ? "font-medium text-foreground" : "text-muted-foreground")}>
                      <span
                        className={cn(
                          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
                          stageDone ? "border-primary bg-primary text-primary-foreground" : active ? "border-primary" : "border-border",
                        )}
                      >
                        {stageDone ? <Check className="h-3.5 w-3.5" /> : active ? <span className="h-2 w-2 animate-pulse rounded-full bg-primary" /> : null}
                      </span>
                      {w.stages[stage]}
                    </li>
                  );
                })}
              </ul>
              {build?.status === "COMPLETED" && build.stage === "CHANNEL_READY" && <p className="text-sm font-medium text-primary">{w.buildReady}</p>}
              {build?.status === "FAILED" && (
                <div className="flex flex-col items-center gap-3 text-center">
                  <p className="max-w-md text-sm text-destructive">{build.error ?? w.buildFailed}</p>
                  <Button variant="outline" onClick={startBuild}>
                    <RefreshCw className="h-4 w-4" />
                    {t.common.tryAgain}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </section>
      )}
    </div>
  );
}

function Stepper({ current }: { current: number }) {
  const { t } = useI18n();
  return (
    <ol className="mb-8 flex items-center justify-center gap-2 sm:gap-3">
      {STEPS.map((s, i) => {
        const Icon = s.icon;
        const done = i < current;
        const active = i === current;
        return (
          <li key={s.key} className="flex items-center gap-2 sm:gap-3">
            <span className={cn("flex items-center gap-2 text-sm", active ? "font-semibold text-foreground" : done ? "text-foreground" : "text-muted-foreground")}>
              <span
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-full border transition-colors",
                  done ? "border-primary bg-primary text-primary-foreground" : active ? "border-primary bg-primary/10 text-primary" : "border-border",
                )}
              >
                {done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
              </span>
              <span className="hidden sm:inline">{t.wizard.steps[s.key]}</span>
            </span>
            {i < STEPS.length - 1 && <span className={cn("h-px w-6 sm:w-10", done ? "bg-primary" : "bg-border")} />}
          </li>
        );
      })}
    </ol>
  );
}

function StepHeading({ title, subtitle, as: Heading = "h1" }: { title: string; subtitle: string; as?: "h1" | "h2" }) {
  return (
    <div className="mb-6 text-center">
      <Heading className={cn("font-bold tracking-tight", Heading === "h1" ? "text-3xl sm:text-4xl" : "text-2xl")}>{title}</Heading>
      <p className="mt-2 text-muted-foreground">{subtitle}</p>
    </div>
  );
}

function LogoPreview({ url, busy, className }: { url: string | null; busy: "generating" | "uploading" | null; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden border border-border bg-secondary/40 shadow-sm", className)}>
      {url && <img src={url} alt={t.wizard.logoAlt} className={cn("h-full w-full object-cover transition-opacity", busy && "opacity-40")} />}
      {busy && <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-primary/20 via-transparent to-primary/20" />}
      {!url && !busy && <Palette className="h-1/3 w-1/3 text-muted-foreground/50" />}
    </div>
  );
}
