"use client";

import Link from "next/link";
import { useEffect } from "react";
import { AppShell } from "@/components/app-shell";
import { SiteMessage } from "@/components/site-message";
import { reportPageError } from "@/components/visit-tracker";

/** A page that crashed while loading: the usual header, sidebar and footer, with Try again. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
    reportPageError(error.message);
  }, [error]);
  return (
    <AppShell active="error">
      <SiteMessage
        title="Something went wrong"
        actions={
          <>
            <button type="button" className="np-primary" onClick={() => reset()}>
              Try again
            </button>
            <Link className="np-secondary" href="/board">
              Go to Previews
            </Link>
          </>
        }
      >
        <p>Mayfly couldn&apos;t show this page just now. Try again in a moment.</p>
      </SiteMessage>
    </AppShell>
  );
}
