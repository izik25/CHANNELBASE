import Link from "next/link";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export const LEGAL_CONTACT_EMAIL = "support@channelbase.online";

const linkClass = "font-medium text-primary hover:underline";

/** Consent line shown at the bottom of the login and register forms. */
export function LegalNotice({ className }: { className?: string }) {
  return (
    <p className={cn("text-center text-xs leading-5 text-muted-foreground", className)}>
      By continuing, you agree to our{" "}
      <Link href="/terms" className={linkClass}>
        Terms of Service
      </Link>{" "}
      and{" "}
      <Link href="/privacy" className={linkClass}>
        Privacy Policy
      </Link>
      .
    </p>
  );
}

export interface LegalSection {
  heading: string;
  body: React.ReactNode;
}

export function LegalPage({ title, updated, intro, sections }: { title: string; updated: string; intro: React.ReactNode; sections: LegalSection[] }) {
  return (
    <div className="min-h-screen bg-gradient-hero px-4 py-12">
      <article className="mx-auto max-w-3xl animate-fade-in">
        <Link href="/" className="mb-10 inline-flex items-center gap-2 text-sm font-semibold">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Sparkles className="h-4 w-4" />
          </span>
          ChannelBase
        </Link>
        <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Last updated: {updated}</p>
        <div className="mt-6 space-y-3 text-[15px] leading-7">{intro}</div>
        {sections.map((section, i) => (
          <section key={section.heading} className="mt-10">
            <h2 className="text-lg font-semibold">
              {i + 1}. {section.heading}
            </h2>
            <div className="mt-3 space-y-3 text-[15px] leading-7 [&_a]:font-medium [&_a]:text-primary hover:[&_a]:underline [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
              {section.body}
            </div>
          </section>
        ))}
        <footer className="mt-16 flex flex-wrap gap-x-6 gap-y-2 border-t pt-6 text-sm text-muted-foreground">
          <Link href="/terms" className="hover:text-foreground">
            Terms of Service
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            Privacy Policy
          </Link>
          <Link href="/login" className="hover:text-foreground">
            Sign in
          </Link>
          <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="hover:text-foreground">
            {LEGAL_CONTACT_EMAIL}
          </a>
        </footer>
      </article>
    </div>
  );
}
