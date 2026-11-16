import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Rubik } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { ToastProvider } from "@/components/ui/toast";
import { I18nProvider } from "@/lib/i18n/provider";
import { getRequestLocale } from "@/lib/i18n/server";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { dirOf } from "@/lib/i18n/config";
import { format } from "@/lib/i18n/format";
import { ConsentProvider } from "@/components/consent";
import { CONSENT_COOKIE, parseConsent } from "@/lib/consent";
import { FALLBACK_PLANS, lowestPrice } from "@/lib/plans";
import { OG_IMAGE } from "@/lib/seo";
import { runtimeEnv, siteUrl } from "@/lib/site";

// One typeface for all five languages: Rubik covers Latin, Cyrillic, Hebrew and Arabic.
// next/font downloads it at build time and serves it from this app (no request to Google from the browser).
const rubik = Rubik({ subsets: ["latin", "cyrillic", "hebrew", "arabic"], variable: "--font-sans", display: "swap" });

export const viewport: Viewport = { themeColor: "#6d34f4" };

/**
 * Defaults for every page. Public pages override title/description/canonical (lib/seo.ts); the
 * homepage fills the description's price from the live plans, other pages use the confirmed one.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getRequestLocale();
  const { meta } = getDictionary(locale);
  const description = format(meta.description, { price: lowestPrice(FALLBACK_PLANS) });
  return {
    metadataBase: new URL(siteUrl()),
    title: meta.title,
    description,
    applicationName: "ChannelBase",
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "48x48" },
        { url: "/favicon.svg", type: "image/svg+xml" },
        { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      ],
      apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
    },
    openGraph: { type: "website", siteName: "ChannelBase", title: meta.title, description, locale: meta.ogLocale, images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title: meta.title, description, images: [OG_IMAGE.url] },
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Cookie if the visitor chose (or was given) a language before; otherwise browser language + country.
  const { locale, detected } = await getRequestLocale();
  // The visitor's cookie choice, so the banner is in the first HTML only for people who haven't chosen.
  const consent = parseConsent((await cookies()).get(CONSENT_COOKIE)?.value);
  // Read per request from the container's environment (see lib/site.ts), never baked into the build.
  const trackingIds = { ga4Id: runtimeEnv("NEXT_PUBLIC_GA4_MEASUREMENT_ID"), metaPixelId: runtimeEnv("NEXT_PUBLIC_META_PIXEL_ID") };

  return (
    <html lang={locale} dir={dirOf(locale)} className={rubik.variable}>
      <body className="font-sans antialiased">
        <I18nProvider locale={locale} dictionary={getDictionary(locale)} detected={detected}>
          <ToastProvider>
            <ConsentProvider initial={consent} ids={trackingIds}>
              <AuthProvider>{children}</AuthProvider>
            </ConsentProvider>
          </ToastProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
