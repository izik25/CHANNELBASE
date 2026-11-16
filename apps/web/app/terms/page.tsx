import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/legal";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal";
import { getRequestLocale } from "@/lib/i18n/server";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { pageMetadata } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getRequestLocale();
  return pageMetadata({
    title: "Terms of Service — ChannelBase",
    description: "The terms that govern your use of ChannelBase.",
    path: "/terms",
    meta: getDictionary(locale).meta,
  });
}

const contact = <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>;

const sections: LegalSection[] = [
  {
    heading: "Your account",
    body: (
      <ul>
        <li>You must be at least 18 years old to use ChannelBase.</li>
        <li>Provide accurate information and keep it up to date.</li>
        <li>
          Keep your sign-in credentials secure. You are responsible for all activity under your account; tell us immediately
          if you suspect unauthorized use.
        </li>
      </ul>
    ),
  },
  {
    heading: "The service",
    body: (
      <p>
        ChannelBase uses AI to help you plan, generate and publish content for online channels. We are continually improving
        it, so features may be added, changed or removed. We may suspend the service temporarily for maintenance or for
        reasons outside our control.
      </p>
    ),
  },
  {
    heading: "Plans and payments",
    body: (
      <ul>
        <li>Building your first channel, including its name, logo, branding and content plan, is free.</li>
        <li>
          Producing videos requires a paid monthly plan. Each plan includes a set number of videos per billing period. A video
          counts against your plan when you start its production.
        </li>
        <li>Unused videos do not carry over to the next billing period, have no cash value and cannot be transferred.</li>
        <li>
          Plans are billed monthly through PayPlus at the prices shown when you subscribe, and renew automatically until you
          cancel. If you cancel, renewals stop and you keep access to the current period&apos;s remaining videos until it ends.
        </li>
        <li>
          If you subscribe during a promotion, the promotional price shown at checkout applies to every renewal for as long as
          that subscription stays active. Switching plans or subscribing again later uses the price shown at that time.
        </li>
        <li>Payments are non-refundable except where the law requires otherwise.</li>
      </ul>
    ),
  },
  {
    heading: "Your content",
    body: (
      <>
        <p>
          You keep whatever rights you have in the prompts and materials you provide and, to the extent the law allows, in the
          content generated for you. You grant us a limited license to host, process and transmit that content solely to
          operate the service for you, including sending it to the AI providers that generate it and to the platforms you
          publish to.
        </p>
        <p>
          You are responsible for the content you create and publish, for having the rights to it, and for complying with
          the rules of each platform you publish to, such as the{" "}
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
            YouTube Terms of Service
          </a>
          .
        </p>
      </>
    ),
  },
  {
    heading: "AI-generated content",
    body: (
      <p>
        AI output can be inaccurate, incomplete or similar to content generated for others. Review everything before you
        publish it. We do not guarantee that generated content is accurate, original or fit for any particular purpose, or that it will
        qualify for monetization on YouTube or any other platform.
      </p>
    ),
  },
  {
    heading: "Acceptable use",
    body: (
      <>
        <p>You agree not to use ChannelBase to:</p>
        <ul>
          <li>create or publish content that is illegal, infringes others&apos; rights, or is hateful, harassing or violent;</li>
          <li>create sexual content involving minors, or any content that exploits or endangers children;</li>
          <li>deceive people, for example through impersonation, fraud or misleading claims;</li>
          <li>send spam or manipulate platform metrics;</li>
          <li>
            interfere with the service, bypass usage limits or security measures, or access it by automated means other than
            those we provide.
          </li>
        </ul>
      </>
    ),
  },
  {
    heading: "Third-party services",
    body: (
      <p>
        ChannelBase connects to services we do not control, such as Google, YouTube, AI providers and PayPlus. Your use of them
        is subject to their own terms, and we are not responsible for their availability or actions.
      </p>
    ),
  },
  {
    heading: "Suspension and termination",
    body: (
      <p>
        You can stop using ChannelBase and ask us to delete your account at any time. We may suspend or close accounts that
        violate these terms or put the service or other users at risk. On termination, your right to use the service ends.
      </p>
    ),
  },
  {
    heading: "Disclaimers",
    body: (
      <p>
        ChannelBase is provided &quot;as is&quot; and &quot;as available&quot;. To the fullest extent the law permits, we
        disclaim all warranties, express or implied, including merchantability, fitness for a particular purpose and
        non-infringement, and we do not guarantee that the service will be uninterrupted or error-free, or that published
        content will achieve any particular results.
      </p>
    ),
  },
  {
    heading: "Limitation of liability",
    body: (
      <p>
        To the fullest extent the law permits, ChannelBase is not liable for any indirect, incidental, special or
        consequential damages, or for lost profits, revenue or data. Our total liability for any claim relating to the service
        is limited to the greater of the amount you paid us in the 12 months before the claim and USD 100.
      </p>
    ),
  },
  {
    heading: "Governing law",
    body: (
      <p>
        These terms are governed by the laws of the State of Israel. Any dispute will be resolved exclusively in the competent
        courts of Tel Aviv-Yafo, Israel.
      </p>
    ),
  },
  {
    heading: "Changes to these terms",
    body: (
      <p>
        We may update these terms. If we make significant changes, we will notify you by email or in the app before they take
        effect. Continuing to use ChannelBase after that means you accept the updated terms.
      </p>
    ),
  },
  {
    heading: "Contact us",
    body: <p>Questions about these terms: {contact}.</p>,
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      updated="November 16, 2026"
      intro={
        <p>
          These terms govern your use of ChannelBase at{" "}
          <Link href="/" className="font-medium text-primary hover:underline">
            channelbase.online
          </Link>
          . By creating an account or using the service, you agree to them and to our{" "}
          <Link href="/privacy" className="font-medium text-primary hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      }
      sections={sections}
    />
  );
}
