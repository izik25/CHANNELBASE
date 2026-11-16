import type { Metadata } from "next";
import { getRequestLocale } from "@/lib/i18n/server";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { pageMetadata } from "@/lib/seo";
import { FaqPageContent } from "@/components/landing/faq-page";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getRequestLocale();
  const { meta } = getDictionary(locale);
  return pageMetadata({ title: meta.faqTitle, description: meta.faqDescription, path: "/faq", meta });
}

/** The homepage FAQ on its own URL, for ads and support replies to link to. */
export default function FaqPage() {
  return <FaqPageContent />;
}
