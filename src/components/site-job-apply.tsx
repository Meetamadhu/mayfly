"use client";

import { useRef, useState, type MouseEvent } from "react";
import { ApplyForm } from "@/components/site-apply-form";

/**
 * "Apply now" on the Careers page: opens the application form over the list. It is a link to the form on the job's
 * own page, so it still works before the script loads, and in a new tab.
 */
export function JobApply({ jobId, title, href }: { jobId: string; title: string; href: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  // The form is added on first use and then kept, so closing the window doesn't lose what was typed.
  const [opened, setOpened] = useState(false);
  const titleId = `ws-apply-${jobId}`;

  function open(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !ref.current?.showModal) return;
    event.preventDefault();
    setOpened(true);
    if (!ref.current.open) ref.current.showModal();
  }

  return (
    <>
      <a className="lp-btn cr-apply" href={`${href}#apply`} onClick={open} aria-label={`Apply now: ${title}`} aria-haspopup="dialog">
        Apply now
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M22 2 11 13M22 2l-7 20-4-9-9-4Z" />
        </svg>
      </a>
      <dialog ref={ref} className="cr-dialog" aria-labelledby={titleId}>
        <header>
          <div>
            <h2 id={titleId}>Apply for {title}</h2>
            <p>
              <a href={href}>Read the full role</a>
            </p>
          </div>
          <button type="button" className="cr-close" aria-label="Close" onClick={() => ref.current?.close()}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </header>
        {opened ? <ApplyForm jobId={jobId} /> : null}
      </dialog>
    </>
  );
}
