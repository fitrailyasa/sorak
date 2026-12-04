import Link from "next/link";

import { loadPublic } from "@/lib/site";

export default async function HomePage() {
  const site = await loadPublic();
  return (
    <div className="stack">
      <h1>{site.description}</h1>
      <p>{site.title} sells numbered tickets, limits how many one person can buy, and caps the resale price. Payment is in rupiah.</p>
      <p>
        <Link className="stamp" href="/events">See events</Link>
      </p>
    </div>
  );
}
