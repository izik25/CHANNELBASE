"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, ImageUp, Lightbulb, Palette, RefreshCw, Rocket, Sparkles, Type, Wand2, Youtube } from "lucide-react";
import { api, ApiError, openEventStream } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { isPlanRequiredError, PlansDialog } from "@/components/plans-dialog";

const EXAMPLE_PROMPTS = [
  "An English YouTube channel for kids aged 4-7 about two funny animals exploring science and space. 3 long episodes and 5 Shorts every week.",
  "A calm, cinematic channel about solo hiking and van life for adults 25-40, focused on mental health and slow living.",
  "A fast-paced trivia and 'did you know' facts channel for teens, punchy editing, 60-second Shorts only.",
  "A bilingual (English/Spanish) cooking channel for busy parents, 10-minute weeknight recipes.",
];

const STEPS = [
  { key: "idea", label: "Idea", icon: Lightbulb },
  { key: "name", label: "Name", icon: Type },
  { key: "logo", label: "Logo", icon: Palette },
  { key: "build", label: "Build", icon: Rocket },
  { key: "youtube", label: "YouTube", icon: Youtube },
] as const;

type Step = (typeof STEPS)[number]["key"];

/** Mirrors CHANNEL_BUILD_STAGES in @channelbase/shared (minus the final CHANNEL_READY). */
const BUILD_STAGES = [
  { key: "UNDERSTANDING_CONCEPT", label: "Understanding your idea" },
  { key: "BUILDING_AUDIENCE", label: "Creating your audience" },
  { key: "CREATING_BRAND", label: "Building your brand" },
  { key: "CREATING_CHARACTERS", label: "Designing characters" },
  { key: "PLANNING_CONTENT", label: "Planning your content" },
  { key: "PREPARING_FIRST_EPISODES", label: "Preparing your first episodes" },
];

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
}

/** A draft channel to pick the wizard back up from (e.g. clicked from the dashboard list). */
export interface WizardResume {
  channelId: string;
  prompt: string;
  name: string;
  tagline: string | null;
  logoUrl: string | null;
  building: boolean;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function ChannelWizard({
  resume,
  onExit,
  initialPrompt,
  autoStart,
  onGuestContinue,
}: {
  resume?: WizardResume | null;
  onExit?: () => void;
  /** Prefills the idea, e.g. the one a visitor typed on the landing page before signing up. */
  initialPrompt?: string;
  /** Jump straight to name suggestions for `initialPrompt` on mount. */
  autoStart?: boolean;
  /** Set for signed-out visitors: called instead of moving past the idea step. */
  onGuestContinue?: (prompt: string) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();

  const [step, setStep] = useState<Step>(resume ? (resume.building ? "build" : "logo") : "idea");
  const [prompt, setPrompt] = useState(resume?.prompt ?? initialPrompt ?? "");
  const [channelId, setChannelId] = useState<string | null>(resume?.channelId ?? null);
  const [savedPrompt, setSavedPrompt] = useState(resume?.prompt ?? "");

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
    else if (autoStart && !resume) goToName();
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
      toast({ title: "Couldn't suggest names", description: errorMessage(err, "Type a name of your own below."), variant: "destructive" });
      setSuggestions((current) => current ?? []);
    } finally {
      setLoadingNames(false);
    }
  }

  function goToName() {
    if (prompt.trim().length < 10) {
      toast({ title: "Tell us a bit more", description: "Describe your channel in at least a sentence or two.", variant: "destructive" });
      return;
    }
    if (onGuestContinue) return onGuestContinue(prompt.trim());
    setStep("name");
    // A changed idea deserves fresh names; going back and forth on the same idea keeps the list.
    if (!suggestions || prompt !== savedPrompt) {
      setSuggestions(null);
      void loadNames([]);
    }
  }

  async function confirmName() {
    if (name.trim().length < 2) {
      toast({ title: "Pick a name", description: "Choose one of the ideas or type your own.", variant: "destructive" });
      return;
    }
    setSavingName(true);
    try {
      const body = { prompt, name: name.trim(), tagline: tagline.trim() || null };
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
      toast({ title: "Couldn't save the name", description: errorMessage(err, "Please try again."), variant: "destructive" });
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
      setLogoError(errorMessage(err, "The logo couldn't be generated. Try again or upload your own."));
    } finally {
      setLogoBusy(null);
    }
  }

  async function uploadLogo(file: File) {
    if (!channelId) return;
    if (!file.type.startsWith("image/")) return setLogoError("Choose an image file (PNG, JPG, WebP or GIF).");
    if (file.size > MAX_UPLOAD_BYTES) return setLogoError("The image is larger than 5 MB.");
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
      setLogoError(errorMessage(err, "The upload failed. Please try again."));
    } finally {
      setLogoBusy(null);
    }
  }

  function watchBuild(id: string) {
    closeStream.current?.();
    closeStream.current = openEventStream(`/channels/${id}/build-status`, (data) => {
      const event = JSON.parse(data) as BuildState;
      setBuild(event);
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
    setBuild({ stage: "UNDERSTANDING_CONCEPT", label: "Understanding your idea", progress: 3, status: "IN_PROGRESS" });
    try {
      await api.post(`/channels/${channelId}/build`);
      watchBuild(channelId);
    } catch (err) {
      if (isPlanRequiredError(err)) setBuildPaywall(err.message);
      setBuild({ stage: "UNDERSTANDING_CONCEPT", label: "Couldn't start the build", progress: 0, status: "FAILED", error: errorMessage(err, "Please try again.") });
    }
  }

  const stepIndex = STEPS.findIndex((s) => s.key === step);

  return (
    <div className="mx-auto max-w-3xl">
      <PlansDialog open={buildPaywall !== null} onOpenChange={(open) => !open && setBuildPaywall(null)} reason={buildPaywall ?? undefined} onSubscribed={startBuild} />
      <Stepper current={stepIndex} />

      {step === "idea" && (
        <section key="idea" className="animate-fade-in">
          <StepHeading title="What do you want to create?" subtitle="Describe your channel's niche and audience. We'll take it from there." />
          <Card>
            <CardContent className="flex flex-col gap-4 pt-6">
              <Textarea
                autoFocus={!onGuestContinue}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="An educational YouTube channel for kids aged 4-7 about two funny animals exploring science and space..."
                className="min-h-32 text-base"
              />
              <div className="flex flex-wrap gap-2">
                {EXAMPLE_PROMPTS.map((p) => (
                  <button
                    key={p}
                    onClick={() => setPrompt(p)}
                    className="rounded-full border border-border bg-secondary/50 px-3 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    {p.length > 70 ? `${p.slice(0, 70)}...` : p}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-3">
                {onExit ? (
                  <Button variant="ghost" onClick={onExit}>
                    Cancel
                  </Button>
                ) : (
                  <span />
                )}
                <Button size="lg" onClick={goToName} className="px-8">
                  <Sparkles className="h-4 w-4" />
                  Suggest names
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      {step === "name" && (
        <section key="name" className="animate-fade-in">
          <StepHeading title="Name your channel" subtitle="Pick one of these ideas or write your own. You can edit anything." />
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
                            "relative flex flex-col items-start gap-1 rounded-xl border p-4 text-left transition-all",
                            selected ? "border-primary bg-primary/5 ring-2 ring-primary/30" : "border-border hover:border-primary/40 hover:bg-secondary/40",
                          )}
                        >
                          <span className="pr-6 font-semibold">{s.name}</span>
                          <span className="text-xs text-muted-foreground">{s.tagline}</span>
                          {selected && (
                            <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </button>
                      );
                    })}
              </div>
              <Button variant="outline" size="sm" className="self-center" onClick={() => loadNames(seenNames)} loading={loadingNames}>
                <RefreshCw className="h-3.5 w-3.5" />
                More ideas
              </Button>

              <div className="grid grid-cols-1 gap-4 border-t pt-5 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="channel-name">Channel name</Label>
                  <Input id="channel-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Your channel name" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="channel-tagline">Tagline</Label>
                  <Input id="channel-tagline" value={tagline} maxLength={90} onChange={(e) => setTagline(e.target.value)} placeholder="One short line about the channel" />
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <Button variant="ghost" onClick={() => setStep("idea")}>
                  <ArrowLeft className="h-4 w-4" />
                  Back
                </Button>
                <Button size="lg" onClick={confirmName} loading={savingName} className="px-8">
                  Continue
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      {step === "logo" && (
        <section key="logo" className="animate-fade-in">
          <StepHeading
            title="Your logo"
            subtitle={logoUrl || logoBusy ? `The face of ${name || "your channel"} on YouTube.` : `How do you want to get a logo for ${name || "your channel"}?`}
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
                    <span className="font-semibold">Design one with AI</span>
                    <span className="text-xs text-muted-foreground">A logo made for &ldquo;{name}&rdquo;. If you don&apos;t love it, you get {LOGO_DRAFTS - 1} more tries.</span>
                  </button>
                  <button
                    onClick={() => fileInput.current?.click()}
                    className="flex flex-col items-center gap-3 rounded-xl border border-border p-6 text-center transition-all hover:border-primary/50 hover:bg-primary/5"
                  >
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-foreground">
                      <ImageUp className="h-6 w-6" />
                    </span>
                    <span className="font-semibold">Upload my own</span>
                    <span className="text-xs text-muted-foreground">PNG, JPG, WebP or GIF, up to 5 MB. Square works best.</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-end gap-6">
                    <LogoPreview url={logoUrl} busy={logoBusy} className="h-44 w-44 rounded-3xl" />
                    <div className="hidden flex-col items-center gap-2 sm:flex">
                      <LogoPreview url={logoUrl} busy={logoBusy} className="h-16 w-16 rounded-full" />
                      <span className="text-[11px] text-muted-foreground">As avatar</span>
                    </div>
                  </div>
                  <div className="text-center">
                    <p className="text-lg font-semibold">{name}</p>
                    {tagline && <p className="text-sm text-muted-foreground">{tagline}</p>}
                  </div>
                  {logoBusy && (
                    <p className="text-sm text-muted-foreground animate-pulse-soft">
                      {logoBusy === "generating" ? `Designing a logo for ${name}...` : "Uploading your logo..."}
                    </p>
                  )}
                  <div className="flex flex-wrap justify-center gap-3">
                    <Button variant="outline" onClick={() => generateLogo()} disabled={!!logoBusy || draftsLeft === 0}>
                      <RefreshCw className="h-4 w-4" />
                      {draftsLeft > 0 ? `Design another (${draftsLeft} left)` : "No designs left"}
                    </Button>
                    <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={!!logoBusy}>
                      <ImageUp className="h-4 w-4" />
                      Upload my own
                    </Button>
                  </div>
                  {draftsLeft === 0 && !logoBusy && <p className="text-xs text-muted-foreground">You&apos;ve used all {LOGO_DRAFTS} designs. Keep this one or upload your own.</p>}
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
                  <ArrowLeft className="h-4 w-4" />
                  Back
                </Button>
                <Button size="lg" onClick={startBuild} disabled={!!logoBusy} className="px-8">
                  <Rocket className="h-4 w-4" />
                  Build my channel
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      {step === "build" && (
        <section key="build" className="animate-fade-in">
          <StepHeading title={`Building ${name}`} subtitle="Brand, characters, a content plan and your first episodes. This takes a moment." />
          <Card>
            <CardContent className="flex flex-col items-center gap-6 py-8">
              <LogoPreview url={logoUrl} busy={null} className="h-20 w-20 rounded-2xl" />
              <div className="w-full max-w-sm">
                <Progress value={build?.progress ?? 0} />
                <p className="mt-2 text-center text-xs text-muted-foreground">{build?.progress ?? 0}%</p>
              </div>
              <ul className="flex w-full max-w-sm flex-col gap-2.5">
                {BUILD_STAGES.map((s, i) => {
                  const currentIndex = build?.status === "COMPLETED" && build.stage === "CHANNEL_READY" ? BUILD_STAGES.length : BUILD_STAGES.findIndex((b) => b.key === build?.stage);
                  const stageDone = i < currentIndex || (i === currentIndex && build?.status === "COMPLETED");
                  const active = i === currentIndex && build?.status === "IN_PROGRESS";
                  return (
                    <li key={s.key} className={cn("flex items-center gap-3 text-sm transition-colors", stageDone ? "text-foreground" : active ? "font-medium text-foreground" : "text-muted-foreground")}>
                      <span
                        className={cn(
                          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
                          stageDone ? "border-primary bg-primary text-primary-foreground" : active ? "border-primary" : "border-border",
                        )}
                      >
                        {stageDone ? <Check className="h-3.5 w-3.5" /> : active ? <span className="h-2 w-2 animate-pulse rounded-full bg-primary" /> : null}
                      </span>
                      {s.label}
                    </li>
                  );
                })}
              </ul>
              {build?.status === "COMPLETED" && build.stage === "CHANNEL_READY" && <p className="text-sm font-medium text-primary">Your channel is ready. Next: putting it on YouTube...</p>}
              {build?.status === "FAILED" && (
                <div className="flex flex-col items-center gap-3 text-center">
                  <p className="max-w-md text-sm text-destructive">{build.error ?? "The build failed."}</p>
                  <Button variant="outline" onClick={startBuild}>
                    <RefreshCw className="h-4 w-4" />
                    Try again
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
              <span className="hidden sm:inline">{s.label}</span>
            </span>
            {i < STEPS.length - 1 && <span className={cn("h-px w-6 sm:w-10", done ? "bg-primary" : "bg-border")} />}
          </li>
        );
      })}
    </ol>
  );
}

function StepHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="mb-6 text-center">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
      <p className="mt-2 text-muted-foreground">{subtitle}</p>
    </div>
  );
}

function LogoPreview({ url, busy, className }: { url: string | null; busy: "generating" | "uploading" | null; className?: string }) {
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden border border-border bg-secondary/40 shadow-sm", className)}>
      {url && <img src={url} alt="Channel logo" className={cn("h-full w-full object-cover transition-opacity", busy && "opacity-40")} />}
      {busy && <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-primary/20 via-transparent to-primary/20" />}
      {!url && !busy && <Palette className="h-1/3 w-1/3 text-muted-foreground/50" />}
    </div>
  );
}
