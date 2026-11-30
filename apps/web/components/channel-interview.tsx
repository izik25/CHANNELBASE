"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, SendHorizontal, Sparkles } from "lucide-react";
import {
  BRIEF_SLOTS,
  BRIEF_SLOT_CHOICES,
  MAX_BRIEF_ANSWERS,
  openBriefSlots,
  voiceChoicesFor,
  type BriefAnswer,
  type BriefSlot,
  type BriefSlots,
  type ChannelBrief,
} from "@channelbase/shared";
import { api } from "@/lib/api-client";
import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * The new-channel interview: a short chat after the idea and before anything is built, so the
 * studio knows exactly what channel and videos to make. The standard questions (who's on screen,
 * standalone vs. a continuing story, narration vs. captions, whose voice) are asked right here and
 * skipped when the idea already answers them; the API adds questions specific to the idea, then
 * sums up the plan, with a follow-up question if something essential is still unclear. The
 * creator can answer with a chip or in their own words, and correct the plan before going on.
 */

interface CustomQuestion {
  question: string;
  options: string[];
  multiSelect: boolean;
}

type Current = { kind: "slot"; slot: BriefSlot } | ({ kind: "custom" } & CustomQuestion);

interface ChatMessage {
  role: "assistant" | "user";
  text: string;
}

export interface InterviewSession {
  /** The idea this interview is about; a different idea starts over. */
  prompt: string;
  messages: ChatMessage[];
  slots: BriefSlots;
  /** Standard questions already asked (answered with a chip or in words). */
  asked: BriefSlot[];
  answers: BriefAnswer[];
  /** The idea's own questions still to ask. */
  queue: CustomQuestion[];
  current: Current | null;
  followUpsAsked: number;
  summary: string | null;
  phase: "starting" | "asking" | "thinking" | "done";
}

/** Leave room for a correction or two at the end. */
const ANSWER_LIMIT = MAX_BRIEF_ANSWERS - 4;
const MAX_ANSWER_CHARS = 600;

/** What the build reads: the standard choices, every question and answer, and the confirmed plan. */
export function briefFromSession(session: InterviewSession | null): ChannelBrief | null {
  if (!session) return null;
  const hasChoice = BRIEF_SLOTS.some((slot) => session.slots[slot] !== undefined);
  if (!hasChoice && !session.answers.length) return null;
  return {
    ...session.slots,
    answers: session.answers.slice(-MAX_BRIEF_ANSWERS),
    summary: session.summary?.slice(0, 2000) ?? undefined,
  };
}

/** Shows a saved brief (a resumed draft) as a finished conversation. */
export function sessionFromBrief(prompt: string, brief: ChannelBrief, fallbackSummary: string): InterviewSession {
  const messages: ChatMessage[] = brief.answers.flatMap((a) => [
    { role: "assistant" as const, text: a.question },
    { role: "user" as const, text: a.answer },
  ]);
  messages.push({ role: "assistant", text: brief.summary ?? fallbackSummary });
  const { answers, summary, ...slots } = brief;
  return { prompt, messages, slots, asked: [...BRIEF_SLOTS], answers, queue: [], current: null, followUpsAsked: 0, summary: summary ?? null, phase: "done" };
}

function say(session: InterviewSession, role: ChatMessage["role"], text: string): InterviewSession {
  return { ...session, messages: [...session.messages, { role, text }] };
}

export function ChannelInterview({
  prompt,
  initialSession,
  onSessionChange,
  onDone,
  onBack,
}: {
  prompt: string;
  initialSession: InterviewSession | null;
  onSessionChange: (session: InterviewSession) => void;
  onDone: (brief: ChannelBrief | null) => void;
  onBack: () => void;
}) {
  const { t, locale } = useI18n();
  const w = t.wizard.interview;
  const [session, setSession] = useState<InterviewSession | null>(initialSession?.prompt === prompt ? initialSession : null);
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const alive = useRef(true);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function update(next: InterviewSession) {
    if (!alive.current) return;
    setSession(next);
    onSessionChange(next);
  }

  // A new idea (or the first visit) starts the interview; one left mid-request (the creator went
  // back while it was thinking) picks up where it stopped.
  const kicked = useRef(false);
  useEffect(() => {
    if (kicked.current) return;
    kicked.current = true;
    if (!session || session.phase === "starting") void start();
    else if (session.phase === "thinking") void finish(session);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [session?.messages.length, session?.phase]);

  const slotQuestion = (slot: BriefSlot) => w.slots[slot].question;

  /** Asks the next question that needs no server call, or returns null when the server is next. */
  function askNextLocally(s: InterviewSession): InterviewSession | null {
    const full = s.answers.length >= ANSWER_LIMIT;
    const slot = full ? undefined : openBriefSlots(s.slots, s.asked)[0];
    if (slot) return { ...say(s, "assistant", slotQuestion(slot)), current: { kind: "slot", slot }, phase: "asking" };
    const [question, ...rest] = full ? [] : s.queue;
    if (question) return { ...say(s, "assistant", question.question), queue: rest, current: { kind: "custom", ...question }, phase: "asking" };
    return null;
  }

  async function start() {
    const base: InterviewSession = {
      prompt,
      messages: [{ role: "assistant", text: w.intro }],
      slots: {},
      asked: [],
      answers: [],
      queue: [],
      current: null,
      followUpsAsked: 0,
      summary: null,
      phase: "starting",
    };
    update(base);
    let s = base;
    try {
      const res = await api.post<{ inferred: BriefSlots; questions: CustomQuestion[] }>("/channels/interview/start", { prompt, locale });
      s = { ...s, slots: res.inferred ?? {}, queue: res.questions ?? [] };
    } catch {
      // Without the studio's questions the standard ones still run.
    }
    const next = askNextLocally(s);
    if (next) update(next);
    else await finish(s);
  }

  /** Asks the API for a follow-up question or the summary of the plan. */
  async function finish(s: InterviewSession) {
    const thinking: InterviewSession = { ...s, current: null, phase: "thinking" };
    update(thinking);
    try {
      const res = await api.post<{ inferred: BriefSlots; followUp: CustomQuestion | null; summary: string | null }>("/channels/interview/next", {
        prompt,
        locale,
        slots: s.slots,
        answers: s.answers.slice(-MAX_BRIEF_ANSWERS),
        followUpsAsked: Math.min(s.followUpsAsked, 10),
      });
      // Typed answers may settle a standard choice; a chip the creator picked always wins.
      const slots = { ...res.inferred, ...s.slots };
      if (res.followUp && s.answers.length < ANSWER_LIMIT) {
        update({ ...say({ ...thinking, slots }, "assistant", res.followUp.question), current: { kind: "custom", ...res.followUp }, followUpsAsked: s.followUpsAsked + 1, phase: "asking" });
        return;
      }
      update({ ...say({ ...thinking, slots }, "assistant", res.summary ?? w.fallbackSummary), summary: res.summary, phase: "done" });
    } catch {
      update({ ...say(thinking, "assistant", w.fallbackSummary), phase: "done" });
    }
  }

  async function answer(text: string, value?: string) {
    if (!session || !text.trim() || session.phase === "thinking" || session.phase === "starting") return;
    const clean = text.trim().slice(0, MAX_ANSWER_CHARS);
    setDraft("");
    setPicked([]);
    const current = session.current;
    // At the end, a message is a change to the plan the creator just read.
    const question = current ? (current.kind === "slot" ? slotQuestion(current.slot) : current.question) : (session.summary ?? w.fallbackSummary);
    let s: InterviewSession = say(session, "user", clean);
    s = { ...s, answers: [...s.answers, { question: question.slice(0, 400), answer: clean }], current: null };
    if (current?.kind === "slot") {
      s = { ...s, asked: [...s.asked, current.slot], slots: value ? { ...s.slots, [current.slot]: value } : s.slots };
    }
    if (current) {
      const next = askNextLocally(s);
      if (next) return update(next);
    }
    await finish(s);
  }

  if (!session) return null;

  const current = session.current;
  const busy = session.phase === "thinking" || session.phase === "starting";
  const chips: Array<{ label: string; value?: string }> = !current
    ? []
    : current.kind === "slot"
      ? (current.slot === "voice" ? voiceChoicesFor(session.slots) : BRIEF_SLOT_CHOICES[current.slot]).map((value) => ({
          label: (w.slots[current.slot].options as Record<string, string>)[value]!,
          value,
        }))
      : current.options.map((label) => ({ label }));
  const multi = current?.kind === "custom" && current.multiSelect;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6">
        <div ref={scroller} className="flex max-h-[26rem] min-h-[14rem] flex-col gap-3 overflow-y-auto pe-1" aria-live="polite">
          {session.messages.map((m, i) => (
            <Bubble key={i} role={m.role} text={m.text} heading={m.role === "assistant" && session.phase === "done" && i === session.messages.length - 1 && session.summary ? w.readyIntro : undefined} />
          ))}
          {busy && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Avatar />
              <span className="flex gap-1" aria-label={w.thinking}>
                {[0, 1, 2].map((d) => (
                  <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60" style={{ animationDelay: `${d * 150}ms` }} />
                ))}
              </span>
            </div>
          )}
        </div>

        {current && !busy && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              {chips.map((chip) => {
                const selected = picked.includes(chip.label);
                return (
                  <button
                    key={chip.label}
                    onClick={() => (multi ? setPicked((p) => (selected ? p.filter((x) => x !== chip.label) : [...p, chip.label])) : answer(chip.label, chip.value))}
                    className={cn(
                      "flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-start text-sm transition-colors",
                      selected ? "border-primary bg-primary/10 text-foreground" : "border-border hover:border-primary/50 hover:bg-primary/5",
                    )}
                  >
                    {selected && <Check className="h-3.5 w-3.5 text-primary" />}
                    {chip.label}
                  </button>
                );
              })}
              {!multi && (
                <button onClick={() => answer(w.youDecide)} className="rounded-full border border-dashed border-border px-3.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
                  {w.youDecide}
                </button>
              )}
            </div>
            {multi && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">{w.pickSeveral}</span>
                <Button size="sm" disabled={!picked.length} onClick={() => answer(picked.join(", "))}>
                  {w.send}
                </Button>
              </div>
            )}
          </div>
        )}

        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void answer(draft);
          }}
        >
          <Input
            value={draft}
            maxLength={MAX_ANSWER_CHARS}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={session.phase === "done" ? w.changeHint : w.typeAnswer}
            disabled={busy}
            aria-label={session.phase === "done" ? w.changeHint : w.typeAnswer}
          />
          <Button type="submit" size="icon" variant="outline" disabled={busy || !draft.trim()} aria-label={w.send} className="shrink-0">
            <SendHorizontal className="h-4 w-4 rtl:rotate-180" />
          </Button>
        </form>

        <div className="flex items-center justify-between gap-3 border-t pt-5">
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            {t.common.back}
          </Button>
          {session.phase === "done" ? (
            <Button size="lg" onClick={() => onDone(briefFromSession(session))} className="px-8">
              {w.continue}
              <ArrowRight className="h-4 w-4 rtl:rotate-180" />
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => onDone(briefFromSession(session))} disabled={session.phase === "starting"}>
              {w.skip}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Avatar() {
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
      <Sparkles className="h-3.5 w-3.5" />
    </span>
  );
}

function Bubble({ role, text, heading }: { role: ChatMessage["role"]; text: string; heading?: string }) {
  if (role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-line rounded-2xl rounded-ee-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground">{text}</p>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2">
      <Avatar />
      <div className="max-w-[85%] rounded-2xl rounded-ss-sm bg-secondary/60 px-4 py-2.5 text-sm">
        {heading && <p className="mb-1 font-semibold">{heading}</p>}
        <p className="whitespace-pre-line">{text}</p>
      </div>
    </div>
  );
}
