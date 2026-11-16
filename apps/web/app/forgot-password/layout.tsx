import type { Metadata } from "next";
import { getRequestLocale } from "@/lib/i18n/server";
import { getDictionary } from "@/lib/i18n/dictionaries";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getRequestLocale();
  // Account recovery pages stay out of search results.
  return { title: `${getDictionary(locale).auth.forgotTitle} — ChannelBase`, robots: { index: false, follow: false } };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
