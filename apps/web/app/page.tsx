import type { Metadata } from "next";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { getRequestLocale } from "@/lib/i18n/server";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { format } from "@/lib/i18n/format";
import { getPublicPlans, lowestPrice } from "@/lib/plans";
import { pageMetadata } from "@/lib/seo";
import { runtimeEnv, siteUrl, SUPPORT_EMAIL } from "@/lib/site";
import type { Plan } from "@/components/plans-dialog";
import { Landing } from "@/components/landing/landing";

export async function generateMetadata(): Promise<Metadata> {
  const [{ locale }, plans] = await Promise.all([getRequestLocale(), getPublicPlans()]);
  const { meta } = getDictionary(locale);
  return pageMetadata({ title: meta.title, description: format(meta.description, { price: lowestPrice(plans) }), path: "/", meta });
}

/** Up to four real stills the owner drops into public/sample-channel/. */
async function sampleStills(): Promise<string[]> {
  try {
    const files = await readdir(path.join(process.cwd(), "public", "sample-channel"));
    return files
      .filter((file) => /\.(png|jpe?g|webp|avif|gif)$/i.test(file))
      .sort()
      .slice(0, 4)
      .map((file) => `/sample-channel/${encodeURIComponent(file)}`);
  } catch {
    return [];
  }
}

/** SoftwareApplication structured data. Offers follow the live plans; no ratings or reviews. */
function jsonLd(plans: Plan[]) {
  const url = `${siteUrl()}/`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "ChannelBase",
        applicationCategory: "MultimediaApplication",
        operatingSystem: "Web",
        url,
        description: "A full YouTube channel that runs itself. AI creates, uploads, and schedules your videos. No experience needed.",
        offers: plans.map((plan) => ({
          "@type": "Offer",
          name: plan.name,
          price: String(Number(plan.priceUsd)),
          priceCurrency: "USD",
          description: `${plan.videosPerMonth} videos a month (${Math.max(1, Math.round(plan.videosPerMonth / 4))} a week). Channel setup, logo, and branding included.`,
          availability: "https://schema.org/InStock",
        })),
      },
      { "@type": "Organization", name: "ChannelBase", url, email: SUPPORT_EMAIL },
    ],
  };
}

export default async function HomePage() {
  const [plans, stills] = await Promise.all([getPublicPlans(), sampleStills()]);
  return (
    <>
      <script
        type="application/ld+json"
        // JSON.stringify output can't close the script tag once "<" is escaped.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd(plans)).replace(/</g, "\\u003c") }}
      />
      <Landing
        plans={plans}
        demo={{
          videoUrl: runtimeEnv("NEXT_PUBLIC_DEMO_VIDEO_URL"),
          posterUrl: runtimeEnv("NEXT_PUBLIC_DEMO_VIDEO_POSTER_URL"),
          captionsUrl: runtimeEnv("NEXT_PUBLIC_DEMO_VIDEO_CAPTIONS_URL"),
        }}
        sample={{ url: runtimeEnv("NEXT_PUBLIC_SAMPLE_CHANNEL_URL"), name: runtimeEnv("NEXT_PUBLIC_SAMPLE_CHANNEL_NAME"), stills }}
      />
    </>
  );
}
