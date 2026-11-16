"use client";

import { useState } from "react";
import { ExternalLink, ImageIcon, Play, Tv } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface DemoConfig {
  /** NEXT_PUBLIC_DEMO_VIDEO_URL: a YouTube or Vimeo link, or a direct MP4/WebM file. */
  videoUrl?: string;
  /** NEXT_PUBLIC_DEMO_VIDEO_POSTER_URL */
  posterUrl?: string;
  /** NEXT_PUBLIC_DEMO_VIDEO_CAPTIONS_URL: a WebVTT file for a self-hosted video. */
  captionsUrl?: string;
}

export interface SampleChannelConfig {
  /** NEXT_PUBLIC_SAMPLE_CHANNEL_URL */
  url?: string;
  /** NEXT_PUBLIC_SAMPLE_CHANNEL_NAME */
  name?: string;
  /** Real stills from public/sample-channel/, at most four. */
  stills: string[];
}

type Embed = { kind: "youtube"; src: string } | { kind: "vimeo"; src: string } | { kind: "file"; src: string };

function toEmbed(url: string): Embed {
  const youtube = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/.exec(url);
  if (youtube) return { kind: "youtube", src: `https://www.youtube-nocookie.com/embed/${youtube[1]}?autoplay=1&rel=0` };
  const vimeo = /vimeo\.com\/(?:video\/)?(\d+)/.exec(url);
  if (vimeo) return { kind: "vimeo", src: `https://player.vimeo.com/video/${vimeo[1]}?autoplay=1&dnt=1` };
  return { kind: "file", src: url };
}

/** Section 3: the product walkthrough and the sample channel slot. Placeholders until assets exist. */
export function DemoSection({ demo, sample }: { demo: DemoConfig; sample: SampleChannelConfig }) {
  const { t } = useI18n();
  const l = t.landing;
  // Hidden until there's a real channel (URL) or real stills: an empty "coming soon" slot reads as a brand-new site.
  const showSample = Boolean(sample.url) || sample.stills.length > 0;
  return (
    <section id="demo" className="container scroll-mt-16 py-16 sm:py-20">
      <div className="mx-auto mb-10 max-w-2xl text-center">
        <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{l.demoTitle}</h2>
        <p className="mt-2 text-muted-foreground">{l.demoIntro}</p>
      </div>
      <div className={cn("mx-auto grid grid-cols-1 gap-6", showSample ? "max-w-5xl lg:grid-cols-[1.6fr_1fr]" : "max-w-4xl")}>
        <figure id="demo-video" className="flex flex-col gap-2">
          <div className="relative aspect-video overflow-hidden rounded-xl border border-border bg-secondary/40">
            {demo.videoUrl ? (
              <DemoPlayer url={demo.videoUrl} posterUrl={demo.posterUrl} captionsUrl={demo.captionsUrl} title={l.demoPlayerTitle} />
            ) : (
              <div id="demo-video-placeholder" className="flex h-full flex-col items-center justify-center gap-3 bg-gradient-hero p-6 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Play className="h-6 w-6 rtl:rotate-180" aria-hidden />
                </span>
                <p className="font-semibold">{l.demoSoonTitle}</p>
                <p className="max-w-sm text-sm text-muted-foreground">{l.demoSoonText}</p>
              </div>
            )}
          </div>
          <figcaption className="text-xs text-muted-foreground">{l.demoCaption}</figcaption>
        </figure>

        {showSample && (
        <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
          <div className="flex items-center gap-2">
            <Tv className="h-5 w-5 text-primary" aria-hidden />
            <h3 className="font-semibold">{l.sampleTitle}</h3>
          </div>
          {sample.url && sample.name && <p className="text-sm font-medium">{sample.name}</p>}
          <p className="text-sm text-muted-foreground">{sample.url ? l.sampleBodyLive : l.sampleBodySoon}</p>
          {sample.stills.length > 0 ? (
            <div className="grid grid-cols-2 gap-2">
              {sample.stills.map((src, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={src} src={src} alt={l.sampleStillAlt.replace("{n}", String(i + 1))} loading="lazy" className="aspect-video w-full rounded-md border border-border object-cover" />
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2 rounded-md border border-dashed border-border p-6 text-xs text-muted-foreground">
              <ImageIcon className="h-4 w-4" aria-hidden />
              {l.sampleStillsEmpty}
            </div>
          )}
          {sample.url ? (
            <a href={sample.url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "outline" }), "mt-auto")}>
              {l.sampleCta}
              <ExternalLink className="h-4 w-4" aria-hidden />
            </a>
          ) : (
            <button type="button" disabled className={cn(buttonVariants({ variant: "outline" }), "mt-auto")}>
              {l.sampleCtaSoon}
            </button>
          )}
        </div>
        )}
      </div>
    </section>
  );
}

/**
 * Click to play. A YouTube/Vimeo player only loads after the click, so the page itself makes no
 * request to them (and sets no third-party cookies) before the visitor chooses to watch. Never
 * autoplays with sound on page load.
 */
function DemoPlayer({ url, posterUrl, captionsUrl, title }: { url: string; posterUrl?: string; captionsUrl?: string; title: string }) {
  const [playing, setPlaying] = useState(false);
  const embed = toEmbed(url);

  if (embed.kind === "file") {
    return (
      <video controls preload="none" poster={posterUrl} className="h-full w-full bg-black object-contain" aria-label={title}>
        <source src={embed.src} />
        {captionsUrl && <track kind="captions" src={captionsUrl} srcLang="en" label="English" default />}
      </video>
    );
  }

  if (playing) {
    return <iframe src={embed.src} title={title} className="h-full w-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />;
  }

  return (
    <button type="button" onClick={() => setPlaying(true)} className="group relative flex h-full w-full items-center justify-center bg-gradient-hero" aria-label={title}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {posterUrl && <img src={posterUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />}
      <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform group-hover:scale-105">
        <Play className="h-7 w-7 rtl:rotate-180" aria-hidden />
      </span>
    </button>
  );
}
