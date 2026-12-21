// The page links every inner screen ends with (polish, fresh-eyes review 2): the same
// links in the same order, the current page marked, and Sign out after them, so it is
// never the first thing under the wordmark. Home (the hub) and the player keep their own.
// e2e/nav.e2e.ts checks each screen.
import Link from "next/link";

const PAGES = [
  { name: "Home", href: "/" },
  { name: "Listen", href: "/listen" },
  { name: "Newsletters", href: "/newsletters" },
  { name: "Reports", href: "/reports" },
  { name: "Delivery time", href: "/settings" },
] as const;

export type SitePage = (typeof PAGES)[number]["name"];

export function SiteNav({ current }: { current?: SitePage }) {
  return (
    <footer className="px-field px-site-foot">
      <nav aria-label="Pages" className="px-row">
        {PAGES.map((p) => (
          <Link key={p.href} href={p.href} className="px-btn px-btn-quiet" aria-current={p.name === current ? "page" : undefined}>
            {p.name}
          </Link>
        ))}
      </nav>
      <form method="post" action="/auth/sign-out">
        <button type="submit" className="px-btn px-btn-quiet">
          Sign out
        </button>
      </form>
    </footer>
  );
}
