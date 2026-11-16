import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// Per request, so PUBLIC_SITE_URL (a staging copy) is honored at runtime.
export const dynamic = "force-dynamic";

/** /sitemap.xml — only public pages that exist and return 200 with content. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/faq`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${base}/terms`, changeFrequency: "monthly", priority: 0.3 },
    { url: `${base}/privacy`, changeFrequency: "monthly", priority: 0.3 },
  ];
}
