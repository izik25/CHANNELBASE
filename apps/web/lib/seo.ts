import type { Metadata } from "next";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { siteUrl } from "@/lib/site";

/** The default share image (public/og/). No product screenshots or numbers on it. */
export const OG_IMAGE = { url: "/og/channelbase-og-1200x630.png", width: 1200, height: 630, alt: "ChannelBase" };

/**
 * Title, description, canonical URL and Open Graph / Twitter card for one public page.
 * Next.js replaces (doesn't merge) a parent's openGraph object, so every page sets all of it.
 */
export function pageMetadata({ title, description, path, meta }: { title: string; description: string; path: string; meta: Dictionary["meta"] }): Metadata {
  // Absolute, so the homepage keeps its trailing slash (https://channelbase.online/).
  const url = `${siteUrl()}${path}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: "ChannelBase",
      title,
      description,
      url,
      locale: meta.ogLocale,
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title, description, images: [OG_IMAGE.url] },
  };
}

/** For signed-in app pages and other URLs that must stay out of search results. */
export const NO_INDEX: Metadata = { robots: { index: false, follow: false } };
