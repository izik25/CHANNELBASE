import type { Metadata } from "next";
import { getRequestLocale } from "@/lib/i18n/server";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { pageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getRequestLocale();
  const { meta } = getDictionary(locale);
  return pageMetadata({ title: meta.loginTitle, description: meta.loginDescription, path: "/login", meta });
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
