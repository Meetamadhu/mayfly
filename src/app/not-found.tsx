import type { Metadata } from "next";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { SiteMessage } from "@/components/site-message";

export const metadata: Metadata = { title: "Page not found · Mayfly", robots: { index: false } };

/** Any address with no page: the usual header, sidebar and footer, with a way back. */
export default function NotFound() {
  return (
    <AppShell active="notfound">
      <SiteMessage
        title="Page not found"
        actions={
          <>
            <Link className="np-primary" href="/board">
              Go to Previews
            </Link>
            <Link className="np-secondary" href="/">
              Mayfly home
            </Link>
          </>
        }
      >
        <p>There&apos;s no page at this address. It may have moved, or the link may be mistyped.</p>
      </SiteMessage>
    </AppShell>
  );
}
