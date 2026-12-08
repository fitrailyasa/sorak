import Link from "next/link";

import { BrandMark } from "@/components/brand-mark";
import { socialKeys, socialLabels, type SocialLinks } from "@/lib/social";

function Icon({ name }: { name: keyof SocialLinks }) {
  const common = { viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": true as const, fill: "currentColor" };
  if (name === "instagram") {
    return (
      <svg {...common}>
        <path d="M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zm5 4.5A4.5 4.5 0 1 0 16.5 12 4.5 4.5 0 0 0 12 7.5zm6.25-1.15a1.1 1.1 0 1 0 1.1 1.1 1.1 1.1 0 0 0-1.1-1.1zM12 9.2A2.8 2.8 0 1 1 9.2 12 2.8 2.8 0 0 1 12 9.2z" />
      </svg>
    );
  }
  if (name === "tiktok") {
    return (
      <svg {...common}>
        <path d="M14 3h2.2a5.2 5.2 0 0 0 3.6 3.4v2.3a7.4 7.4 0 0 1-3.6-1v6.6a5.7 5.7 0 1 1-5.7-5.7c.2 0 .5 0 .7.1v2.5a3.2 3.2 0 1 0 2.3 3.1V3z" />
      </svg>
    );
  }
  if (name === "youtube") {
    return (
      <svg {...common}>
        <path d="M23 12.2s0-3.2-.4-4.6a3 3 0 0 0-2.1-2.1C18.9 5 12 5 12 5s-6.9 0-8.5.5a3 3 0 0 0-2.1 2.1C1 9 1 12.2 1 12.2s0 3.2.4 4.6a3 3 0 0 0 2.1 2.1C5.1 19.4 12 19.4 12 19.4s6.9 0 8.5-.5a3 3 0 0 0 2.1-2.1c.4-1.4.4-4.6.4-4.6zM9.8 15.5v-6.6l6.2 3.3z" />
      </svg>
    );
  }
  if (name === "github") {
    return (
      <svg {...common}>
        <path d="M12 .5A11.5 11.5 0 0 0 8.2 22.9c.6.1.8-.2.8-.6v-2.1c-3.3.7-4-1.6-4-1.6-.5-1.3-1.3-1.6-1.3-1.6-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.4 11.4 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .4.2.7.8.6A11.5 11.5 0 0 0 12 .5z" />
      </svg>
    );
  }
  if (name === "x") {
    return (
      <svg {...common}>
        <path d="M17.6 3h3.1l-6.8 7.8L22 21h-6.2l-4.8-6.3L5.7 21H2.6l7.3-8.4L2 3h6.3l4.4 5.8L17.6 3zm-1.1 16.2h1.7L7.5 4.7H5.7l10.8 14.5z" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M14 9h3V6h-3c-2.2 0-4 1.8-4 4v2H8v3h2v7h3v-7h2.6l.4-3H13v-2c0-.6.4-1 1-1z" />
    </svg>
  );
}

export function Footer({ title, social }: { title: string; social: SocialLinks }) {
  const links = socialKeys.filter((key) => social[key].trim());
  return (
    <footer className="site-foot">
      <div className="ft-glow" aria-hidden="true" />
      <div className="ft-inner">
        <div className="ft-brand">
          <Link href="/" className="ft-logo">
            <BrandMark size={28} />
            <strong>{title}</strong>
          </Link>
          <p>Concert and festival tickets for real fans. Numbered, capped on resale, paid in rupiah.</p>
          {links.length > 0 ? (
            <nav className="ft-social" aria-label="Social">
              {links.map((key) => (
                <a key={key} href={social[key]} target="_blank" rel="noopener noreferrer" aria-label={socialLabels[key]}>
                  <Icon name={key} />
                </a>
              ))}
            </nav>
          ) : null}
        </div>
        <nav className="ft-col" aria-label="Fans">
          <span className="ft-head">Fans</span>
          <Link href="/events">Concerts</Link>
          <Link href="/my-tickets">My tickets</Link>
          <Link href="/#how-it-works">How It Works</Link>
          <Link href="/#faq">FAQ</Link>
        </nav>
        <nav className="ft-col" aria-label="Rules and hosting">
          <span className="ft-head">Rules</span>
          <Link href="/#resale-rules">Resale Rules</Link>
          <Link href="/#gate">Gate QR</Link>
          <Link href="/organizer">Host an Event</Link>
        </nav>
      </div>
      <div className="ft-word" aria-hidden="true">{title}</div>
      <div className="ft-base">
        <span>© {new Date().getFullYear()} {title}</span>
        <span className="ft-mono">PAID IN RUPIAH · QR REFRESHES EVERY 30s</span>
      </div>
    </footer>
  );
}
