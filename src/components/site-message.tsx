import type { ReactNode } from "react";
import { MayflyMark } from "@/components/admin-header";

/** A short message card (404, error, no live preview) shown inside the app shell, so the page keeps the site header and footer. */
export function SiteMessage({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="site-message" aria-labelledby="site-message-title">
      <MayflyMark className="site-message-mark" />
      <h1 id="site-message-title">{title}</h1>
      <div className="site-message-body">{children}</div>
      {actions ? <div className="site-message-actions">{actions}</div> : null}
    </section>
  );
}
