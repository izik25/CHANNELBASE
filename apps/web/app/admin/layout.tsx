import { NO_INDEX } from "@/lib/seo";

/** Signed-in / internal pages stay out of search results (robots.txt disallows them too). */
export const metadata = NO_INDEX;

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
