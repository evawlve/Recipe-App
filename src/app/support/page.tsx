import type { Metadata } from 'next';
import Link from 'next/link';

// Fully static support page: the App Store listing's Support URL (required for
// submission). Like the privacy page beside it, it must never depend on the
// database or auth — a support URL that 500s is an App Review rejection.
export const dynamic = 'force-static';

// The published support address. Diego's decision (2026-11-30): it forwards through
// Cloudflare Email Routing on kindahealthy.app to the team inbox. Do not change it
// without his say-so. The privacy page keeps its own contact constant.
const SUPPORT_EMAIL = 'support@kindahealthy.app';

export const metadata: Metadata = {
  title: 'Support — Kinda Healthy',
  description:
    'How to get help with Kinda Healthy: email support, what to include, and how to delete your account.',
};

const INCLUDE: { lead: string; text: string }[] = [
  {
    lead: 'What you logged.',
    text: 'For a food that came out wrong, the exact words you typed or the barcode you scanned.',
  },
  {
    lead: 'What you expected,',
    text: 'and what the app showed instead.',
  },
  {
    lead: 'A screenshot,',
    text: 'if you can take one.',
  },
  {
    lead: 'Your iPhone model and iOS version.',
    text: 'You can find both in the iPhone’s Settings, under General › About.',
  },
];

export default function SupportPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="text-4xl font-black tracking-tight sm:text-5xl">
        Support
      </h1>
      <p className="mt-3 text-base font-bold text-muted">
        Kinda Healthy · Help with the app
      </p>

      <p className="mt-6 text-lg font-semibold leading-relaxed text-muted">
        A question, a food that logged wrong, or something that does not work?
        Email us. A person reads every message.
      </p>

      <section className="mt-12">
        <h2 className="text-2xl font-extrabold tracking-tight">Email</h2>
        <div className="chunky-card mt-4 p-6">
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="text-base font-extrabold underline decoration-2 underline-offset-4"
          >
            {SUPPORT_EMAIL}
          </a>
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-2xl font-extrabold tracking-tight">
          What helps us help you
        </h2>
        <ul className="mt-4 space-y-3">
          {INCLUDE.map((item) => (
            <li
              key={item.lead}
              className="border-l-4 border-border pl-4 text-base font-semibold leading-relaxed text-muted"
            >
              <strong className="text-foreground">{item.lead} </strong>
              {item.text}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-12">
        <h2 className="text-2xl font-extrabold tracking-tight">Your account</h2>
        <p className="mt-4 text-base font-semibold leading-relaxed text-muted">
          To delete your account and everything stored with it, open{' '}
          <strong className="text-foreground">Profile</strong>, tap{' '}
          <strong className="text-foreground">Settings</strong>, then{' '}
          <strong className="text-foreground">Delete account</strong>. You can
          also email us and we will delete it for you.
        </p>
        <p className="mt-4 text-base font-semibold leading-relaxed text-muted">
          What we collect and how we handle it is in our{' '}
          <Link
            href="/privacy"
            className="font-extrabold text-foreground underline decoration-2 underline-offset-4"
          >
            Privacy Policy
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
