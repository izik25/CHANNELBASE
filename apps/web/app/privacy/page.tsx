import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/legal";
import { CookieSettingsButton, DoNotSellButton } from "@/components/consent";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal";
import { getRequestLocale } from "@/lib/i18n/server";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { pageMetadata } from "@/lib/seo";

// Working copy pending legal review (US state privacy law + Israeli governing law). Keep the facts in
// step with the code: payment processor, AI providers, cookie names and what lib/analytics.ts sends.

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getRequestLocale();
  return pageMetadata({
    title: "Privacy Policy — ChannelBase",
    description: "How ChannelBase collects, uses, and protects your information, including cookies, analytics, and advertising.",
    path: "/privacy",
    meta: getDictionary(locale).meta,
  });
}

const contact = <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>;
const inlineButton = "font-medium text-primary hover:underline";

const sections: LegalSection[] = [
  {
    heading: "Who we are and how to contact us",
    body: (
      <p>
        The service is provided at{" "}
        <Link href="/" className="font-medium text-primary hover:underline">
          https://channelbase.online
        </Link>
        . For privacy questions, requests, or complaints, email {contact}.
      </p>
    ),
  },
  {
    heading: "Information we collect",
    body: (
      <ul>
        <li>
          <strong>Account information.</strong> Your email address and, if you provide it, your name. If you sign up with a
          password, we store only a one-way hash of it, never the password itself.
        </li>
        <li>
          <strong>Google sign-in.</strong> If you continue with Google, we receive your name, email address, and Google
          account identifier. We do not receive your Google password.
        </li>
        <li>
          <strong>Content you create.</strong> The channel descriptions and prompts you enter, and the brands, characters,
          scripts, images, audio, and videos generated from them.
        </li>
        <li>
          <strong>Connected platforms.</strong> If you connect a publishing account such as YouTube, we store the access
          tokens it issues (encrypted at rest) and the connected channel&apos;s name and identifier.
        </li>
        <li>
          <strong>Technical and security data.</strong> The IP address and browser information of each sign-in session, and a
          log of security-relevant account actions. We also receive standard server logs (IP address, user agent, referring
          URL, and request time) needed to operate and secure the service.
        </li>
        <li>
          <strong>Usage and billing.</strong> Your plan, the videos you produce in each billing period, and your subscription
          status. If you buy a plan, payment is handled by PayPlus; we never see or store your full card details.
        </li>
        <li>
          <strong>Waitlist and support.</strong> If you join a launch or founding-member list, we store the email address you
          submit, when you submitted it, and the channel idea you had typed on the page, if any. If you email us, we keep the
          correspondence needed to help you.
        </li>
        <li>
          <strong>Cookies and similar technologies.</strong> See section 5.
        </li>
      </ul>
    ),
  },
  {
    heading: "How we use information",
    body: (
      <>
        <p>We use your information to:</p>
        <ul>
          <li>provide the service: build your channels, generate content, and publish it where you tell us to;</li>
          <li>keep your account secure, prevent abuse, and enforce usage limits;</li>
          <li>track your plan&apos;s video usage and process payments;</li>
          <li>contact you about your account, your waitlist signup, or important changes to the service;</li>
          <li>
            <strong>if you consent:</strong> measure how the website is used (analytics, using Google Analytics 4);
          </li>
          <li>
            <strong>if you consent:</strong> measure and improve our advertising, including attributing visits, sign-ups,
            checkout starts, and purchases to ads we run on Meta (Facebook and Instagram), using the Meta Pixel and Meta&apos;s
            Conversions API.
          </li>
        </ul>
        <p>
          We do not use your generated scripts, videos, prompts, or YouTube tokens for advertising, and we never send them to
          advertising or analytics partners. We do not sell your personal information for money. If you allow advertising
          cookies, we may &quot;share&quot; personal information for cross-context behavioral advertising, as California law
          defines that term. You can opt out at any time, as described in sections 5 and 8.
        </p>
      </>
    ),
  },
  {
    heading: "How we share information",
    body: (
      <>
        <p>We share information only as needed to run the service and, if you consent, to measure analytics and ads:</p>
        <ul>
          <li>
            <strong>AI providers</strong> receive the prompts and content needed to generate text, images, voice, music, and
            video for you. Today these are OpenAI and Replicate (which runs the video and music models we use); depending on
            configuration we may also use Anthropic, ElevenLabs, or Runway.
          </li>
          <li>
            <strong>Hosting and infrastructure providers</strong>, including Hostinger, which hosts our servers.
          </li>
          <li>
            <strong>PayPlus</strong> processes payments. We do not receive your full card number.
          </li>
          <li>
            <strong>Google</strong>: if you use Google sign-in or connect YouTube, Google processes that authentication or
            connection under its own terms. ChannelBase&apos;s use of information received from Google APIs adheres to the{" "}
            <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements.
          </li>
          <li>
            <strong>Meta Platforms</strong>: if you allow advertising cookies, we send Meta event data (that a page was viewed,
            or that a waitlist signup, registration, checkout start, or purchase happened, with the plan and amount for
            checkouts and purchases) and limited matching data: a hashed (SHA-256) email address and account ID, your IP
            address, browser user agent, and Meta&apos;s own browser cookies. Meta may also set or read cookies in your
            browser, subject to your consent and Meta&apos;s own policies.
          </li>
          <li>
            <strong>Google Analytics</strong>: if you allow analytics cookies, Google processes usage data (pages viewed,
            device, browser, and approximate location derived by Google) as described in Google&apos;s documentation.
          </li>
          <li>We may also disclose information when required by law or to protect the rights and safety of our users or the service.</li>
        </ul>
        <p>
          We do not sell your personal information for money. California residents have the right to opt out of the sale or
          sharing of personal information, including sharing for cross-context behavioral advertising (see section 8).
        </p>
      </>
    ),
  },
  {
    heading: "Cookies and similar technologies",
    body: (
      <>
        <p>We use three categories:</p>
        <ul>
          <li>
            <strong>Necessary</strong>: required to run the site, keep you signed in, secure the service, and remember your
            choices. This includes the session token we keep in your browser&apos;s local storage, and first-party cookies for
            your language (<code>cb_locale</code>) and your cookie choices (<code>cb_consent</code>). These do not require
            consent.
          </li>
          <li>
            <strong>Analytics</strong>: Google Analytics 4, used to understand aggregate site usage. Loaded only if you opt in.
          </li>
          <li>
            <strong>Advertising</strong>: the Meta Pixel and Meta&apos;s Conversions API, used to measure the performance of
            our ads and to help us reach people who might be interested in ChannelBase. Loaded only if you opt in.
          </li>
        </ul>
        <p>
          Until you choose, only necessary cookies and storage are used. You can accept all, reject non-essential cookies, or
          manage your preferences in our cookie banner, and change your mind later with{" "}
          <CookieSettingsButton className={inlineButton} /> at the bottom of every page. If your browser sends a Global
          Privacy Control (GPC) signal, we treat it as an opt-out of advertising sale and sharing.
        </p>
        <p>
          If the homepage shows an embedded product video hosted on YouTube or Vimeo, the player only loads when you click
          play; that provider&apos;s own policies then apply.
        </p>
      </>
    ),
  },
  {
    heading: "Retention",
    body: (
      <p>
        We keep your information for as long as your account is active. If you ask us to delete your account, we delete your
        personal information and content within 30 days, except where we must keep it to meet legal, tax, or accounting
        obligations, or to resolve disputes. Database backups are kept for 14 days and then overwritten, unless a longer
        period is legally required. Waitlist emails are kept until you ask us to remove them or we close the list, and are
        then deleted within 30 days unless we must retain them.
      </p>
    ),
  },
  {
    heading: "Security",
    body: (
      <p>
        All traffic to ChannelBase is encrypted with HTTPS. Passwords are hashed. Platform tokens are encrypted at rest. No
        system is perfectly secure, so please use a strong, unique password and tell us immediately if you suspect
        unauthorized access to your account.
      </p>
    ),
  },
  {
    heading: "Your privacy rights (including California and other US states)",
    body: (
      <>
        <p>Depending on where you live, you may have the right to:</p>
        <ul>
          <li>
            <strong>know and access</strong> the personal information we have collected about you and how we use and share it;
          </li>
          <li>
            <strong>correct</strong> inaccurate personal information;
          </li>
          <li>
            <strong>delete</strong> personal information, subject to legal exceptions;
          </li>
          <li>
            <strong>export</strong> a copy of your information in a portable format;
          </li>
          <li>
            <strong>opt out of the sale or sharing</strong> of personal information, including sharing for cross-context
            behavioral advertising (for example, Meta advertising measurement);
          </li>
          <li>
            <strong>limit the use and disclosure of sensitive personal information</strong>, where that right applies;
          </li>
          <li>
            <strong>not be discriminated against</strong> for exercising these rights;
          </li>
          <li>
            use an <strong>authorized agent</strong> to make a request, where the law allows it, with proof we may reasonably
            require.
          </li>
        </ul>
        <p>
          To exercise these rights, email {contact} from the address on your account, or write to us with enough information
          to verify your request. We will verify your identity before completing most requests. If we refuse a request, we
          will explain why and how you may appeal, if an appeal right applies.
        </p>
        <p>
          You can opt out of sale and sharing at any time with{" "}
          <DoNotSellButton className={inlineButton}>Do Not Sell or Share My Personal Information</DoNotSellButton> (also at the
          bottom of every page), which turns off advertising measurement in your browser, or by sending a GPC signal. We do
          not use sensitive personal information to infer characteristics about you beyond what is needed to provide the
          service. We do not have actual knowledge that we sell or share the personal information of consumers under 16.
        </p>
        <p>
          You can also revoke ChannelBase&apos;s access to your Google account at any time from your{" "}
          <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">
            Google account settings
          </a>
          .
        </p>
        <p>
          If you are in the EEA, the UK, or another region with additional rights, email us and we will handle your request as
          applicable law requires. Wherever you are, you can refuse analytics and advertising cookies in the cookie banner.
        </p>
      </>
    ),
  },
  {
    heading: "Categories of personal information (CCPA summary)",
    body: (
      <>
        <p>
          In the past 12 months we may have collected the following categories, depending on how you use the site: identifiers
          (name, email, IP address, cookie IDs, account IDs); customer records and commercial information (plan, billing
          status, waitlist signup); internet or other electronic network activity (site usage, device and browser data, event
          data for ad measurement); audio, visual, and other content you submit or that we generate for you; professional or
          employment information only if you include it in a prompt (we do not ask for it); and inferences only as needed to
          run your content plan, not to build a marketing profile of you.
        </p>
        <p>
          We disclose these categories to the service providers and the analytics and advertising partners in section 4, for
          the purposes in section 3. We do not sell personal information for money. With your consent, we share identifiers
          and internet activity with Meta for advertising measurement, and you may opt out at any time.
        </p>
      </>
    ),
  },
  {
    heading: "International transfers",
    body: (
      <p>
        We and some of our providers may process information in Israel, the United States, and other countries, which may
        have different data-protection rules than your home country. We use these providers so we can operate the service,
        and we take contractual and technical steps appropriate to the relationship, including HTTPS and the providers&apos;
        own terms.
      </p>
    ),
  },
  {
    heading: "Children",
    body: (
      <p>
        ChannelBase is intended for users aged 18 and over. We do not knowingly collect personal information from anyone under
        18. If you believe a minor has created an account, contact us and we will delete it.
      </p>
    ),
  },
  {
    heading: "Changes to this policy",
    body: (
      <p>
        We may update this policy from time to time. If we make significant changes, we will notify you by email or in the
        app before they take effect. The date at the top of this page shows when it was last updated.
      </p>
    ),
  },
  {
    heading: "Contact us",
    body: <p>Questions or requests about your privacy: {contact}.</p>,
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      updated="November 16, 2026"
      intro={
        <>
          <p>
            ChannelBase (&quot;ChannelBase,&quot; &quot;we,&quot; &quot;us&quot;) provides a web service that helps you plan,
            generate, and publish content for online channels, including YouTube. This policy explains what information we
            collect, how we use and share it, and the rights that may be available to you, including rights under US state
            privacy laws such as the California Consumer Privacy Act (CCPA) as amended by the CPRA.
          </p>
          <p>ChannelBase is intended for users aged 18 and over. We do not knowingly collect personal information from anyone under 18.</p>
        </>
      }
      sections={sections}
    />
  );
}
