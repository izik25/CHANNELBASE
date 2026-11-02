import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_CONTACT_EMAIL, LegalPage, type LegalSection } from "@/components/legal";

export const metadata: Metadata = {
  title: "Privacy Policy — ChannelBase",
  description: "How ChannelBase collects, uses and protects your information.",
};

const contact = <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>;

const sections: LegalSection[] = [
  {
    heading: "Information we collect",
    body: (
      <ul>
        <li>
          <strong>Account information.</strong> Your email address and, if you provide it, your name. If you sign up with a
          password, we store only a one-way hash of it, never the password itself.
        </li>
        <li>
          <strong>Google sign-in.</strong> If you continue with Google, we receive your name, email address and Google
          account identifier. We do not receive your Google password.
        </li>
        <li>
          <strong>Content you create.</strong> The channel descriptions and prompts you enter, and the brands, characters,
          scripts, images, audio and videos generated from them.
        </li>
        <li>
          <strong>Connected platforms.</strong> If you connect a publishing account such as YouTube, we store the access
          tokens it issues (encrypted at rest) and the connected channel&apos;s name and identifier.
        </li>
        <li>
          <strong>Technical and security data.</strong> The IP address and browser information of each sign-in session, and
          a log of security-relevant account actions.
        </li>
        <li>
          <strong>Usage and billing.</strong> Your credit balance and the usage that consumes it. If you buy a paid plan,
          payment is handled by Stripe; we never see or store your full card details.
        </li>
      </ul>
    ),
  },
  {
    heading: "How we use your information",
    body: (
      <>
        <p>We use your information to:</p>
        <ul>
          <li>provide the service: build your channels, generate content and publish it where you tell us to;</li>
          <li>keep your account secure, prevent abuse and enforce usage limits;</li>
          <li>track credits and process payments;</li>
          <li>contact you about your account or important changes to the service.</li>
        </ul>
        <p>We do not sell your personal information and we do not use it for advertising.</p>
      </>
    ),
  },
  {
    heading: "Service providers we share data with",
    body: (
      <>
        <p>We share information only as needed to run the service:</p>
        <ul>
          <li>
            <strong>AI providers</strong> (such as Anthropic, OpenAI, ElevenLabs and Runway) receive the prompts and content
            needed to generate text, images, voice and video for you.
          </li>
          <li>
            <strong>Google</strong> for sign-in, and <strong>YouTube</strong> or other platforms you connect, when you
            publish to them.
          </li>
          <li>
            <strong>Stripe</strong> for payments.
          </li>
          <li>
            <strong>Hostinger</strong>, which hosts our servers.
          </li>
        </ul>
        <p>We may also disclose information when required by law or to protect the rights and safety of our users.</p>
        <p>
          ChannelBase&apos;s use of information received from Google APIs adheres to the{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
      </>
    ),
  },
  {
    heading: "Cookies and local storage",
    body: (
      <p>
        To keep you signed in, we store a session token in your browser&apos;s local storage. We do not use advertising or
        third-party tracking cookies.
      </p>
    ),
  },
  {
    heading: "Data retention",
    body: (
      <p>
        We keep your information for as long as your account is active. If you ask us to delete your account, we delete
        your personal information and content within 30 days, except where we must keep it to meet legal obligations.
        Database backups are kept for 14 days and then overwritten.
      </p>
    ),
  },
  {
    heading: "Security",
    body: (
      <p>
        All traffic to ChannelBase is encrypted with HTTPS, passwords are hashed and platform tokens are encrypted at rest.
        No system is perfectly secure, so please use a strong, unique password and tell us immediately if you suspect
        unauthorized access to your account.
      </p>
    ),
  },
  {
    heading: "Your rights",
    body: (
      <>
        <p>
          Depending on where you live, you may have the right to access, correct, export or delete your personal information,
          and to object to certain uses of it. To exercise these rights, email us at {contact}.
        </p>
        <p>
          You can also revoke ChannelBase&apos;s access to your Google account at any time from your{" "}
          <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">
            Google account settings
          </a>
          .
        </p>
      </>
    ),
  },
  {
    heading: "Age requirement",
    body: (
      <p>
        ChannelBase is intended for users aged 18 and over. We do not knowingly collect personal information from anyone
        under 18. If you believe a minor has created an account, contact us and we will delete it.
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
      updated="November 2, 2026"
      intro={
        <p>
          This policy explains what information ChannelBase (&quot;we&quot;, &quot;us&quot;) collects when you use{" "}
          <Link href="/" className="font-medium text-primary hover:underline">
            channelbase.online
          </Link>
          , how we use it, and the choices you have.
        </p>
      }
      sections={sections}
    />
  );
}
