import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// Per request, so PUBLIC_SITE_URL (a staging copy) is honored at runtime.
export const dynamic = "force-dynamic";

/** /robots.txt — public marketing pages are crawlable; the signed-in app and the API are not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/dashboard", "/admin", "/api/", "/auth/", "/channels/", "/episodes/", "/settings/", "/profile", "/billing/", "/reset-password", "/forgot-password", "/verify-email"],
      },
    ],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
