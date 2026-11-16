import type { Metadata } from "next";
import { getRequestLocale } from "@/lib/i18n/server";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { NotFoundContent } from "@/components/not-found-content";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getRequestLocale();
  // Next.js adds noindex to 404 responses itself.
  return { title: getDictionary(locale).meta.notFoundTitle };
}

/** A real 404 (status 404, noindex) in the site chrome, not a soft-404 copy of the homepage. */
export default function NotFound() {
  return <NotFoundContent />;
}
