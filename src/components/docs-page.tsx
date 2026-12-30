"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { DOC_PAGES, DOC_SECTIONS, docHeadings, docHref, docText, headingId, type DocBlock, type DocPage } from "@/lib/docs-content";

/** **bold**, `code` and [text](/link) inside a line. Everything else is plain text (React escapes it). */
function Inline({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*]+)\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    if (match[1]) parts.push(<strong key={key++}>{match[1]}</strong>);
    else if (match[2]) parts.push(<code key={key++}>{match[2]}</code>);
    else if (match[3]) {
      const href = match[4];
      const external = /^https?:/.test(href) || href === "/contact";
      parts.push(
        <a key={key++} href={href} {...(external ? { target: "_blank", rel: "noopener" } : {})}>
          {match[3]}
        </a>,
      );
    } else if (match[5]) parts.push(<em key={key++}>{match[5]}</em>);
    last = pattern.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

function Block({ block, id }: { block: DocBlock; id?: string }) {
  if ("h2" in block)
    return (
      <h2 id={id}>
        <a className="dc-anchor" href={`#${id}`} aria-hidden="true" tabIndex={-1}>
          #
        </a>
        {block.h2}
      </h2>
    );
  if ("h3" in block) return <h3>{block.h3}</h3>;
  if ("p" in block)
    return (
      <p>
        <Inline text={block.p} />
      </p>
    );
  if ("note" in block)
    return (
      <aside className="dc-note">
        <span className="dc-note-label">Note</span>
        <p>
          <Inline text={block.note} />
        </p>
      </aside>
    );
  if ("code" in block) return <CodeBlock code={block.code} />;
  if ("image" in block) return <ImageBlock image={block.image} />;
  if ("video" in block)
    return (
      <figure className="dc-video">
        {/* Nothing is downloaded until someone presses play. */}
        <video src={block.video.src} poster={block.video.poster} preload="none" playsInline controls aria-label={block.video.title} />
        <details>
          <summary>Read the transcript</summary>
          {block.video.transcript.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </details>
      </figure>
    );
  if ("ul" in block)
    return (
      <ul className="dc-ul">
        {block.ul.map((item) => (
          <li key={item}>
            <Inline text={item} />
          </li>
        ))}
      </ul>
    );
  if ("ol" in block)
    return (
      <ol className="dc-steps">
        {block.ol.map((item, i) => (
          <li key={item}>
            <span className="dc-step-num" aria-hidden="true">
              {i + 1}
            </span>
            <span className="dc-step-body">
              <Inline text={item} />
            </span>
          </li>
        ))}
      </ol>
    );
  if ("table" in block)
    return (
      <div className="dc-table">
        <table>
          <thead>
            <tr>
              {block.table.head.map((cell, i) => (
                <th key={i}>
                  <Inline text={cell} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i}>
                    <Inline text={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  return (
    <div className="dc-cards">
      {block.cards.map((card) => (
        <a key={card.href} className="dc-card" href={card.href}>
          <strong>{card.title}</strong>
          <span>{card.text}</span>
          <span className="dc-card-go" aria-hidden="true">
            →
          </span>
        </a>
      ))}
    </div>
  );
}

/** A picture that fits the column. Zooming in enlarges it inside a scrollable frame. */
function ImageBlock({ image }: { image: { src: string; alt: string; width: number; height: number } }) {
  const [zoomed, setZoomed] = useState(false);
  return (
    <figure className="dc-figure">
      <div className="dc-figure-bar">
        <button type="button" onClick={() => setZoomed((value) => !value)}>
          {zoomed ? "Zoom out" : "Zoom in"}
        </button>
        <a href={image.src} target="_blank" rel="noopener">
          Open full size
        </a>
      </div>
      <div className="dc-figure-frame" data-zoomed={zoomed ? "1" : undefined} tabIndex={zoomed ? 0 : undefined}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image.src} alt={image.alt} width={image.width} height={image.height} loading="lazy" onClick={() => setZoomed((value) => !value)} />
      </div>
    </figure>
  );
}

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="dc-code">
      <pre>
        <code>{code}</code>
      </pre>
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard
            ?.writeText(code)
            .then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => undefined)
        }
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function pageLabel(page: DocPage) {
  return page.slug === "" ? "Introduction" : page.title;
}

function sectionHref(section: string) {
  const first = DOC_PAGES.find((page) => page.section === section);
  return first ? docHref(first) : "/docs";
}

/** Sections across the top, and the pages of the open section as a second row. Search filters the page row. */
function DocTabs({ current, query }: { current: DocPage; query: string }) {
  const q = query.trim().toLowerCase();
  const matches = DOC_PAGES.filter((page) => !q || docText(page).toLowerCase().includes(q));
  const pages = q ? matches : matches.filter((page) => page.section === current.section);
  return (
    <>
      <div className="dc-tabs">
        <nav className="dc-tab-sections" aria-label="Docs sections">
          {DOC_SECTIONS.map((section) => (
            <a key={section} href={sectionHref(section)} aria-current={section === current.section ? "page" : undefined}>
              {section}
            </a>
          ))}
        </nav>
      </div>
      {pages.length ? (
        <nav className="dc-tab-pages" aria-label={q ? "Matching pages" : "Pages in this section"}>
          {pages.map((page) => (
            <a key={page.slug || "index"} href={docHref(page)} aria-current={page.slug === current.slug ? "page" : undefined}>
              {q && page.section !== current.section ? `${page.section}: ${pageLabel(page)}` : pageLabel(page)}
            </a>
          ))}
        </nav>
      ) : (
        <p className="dc-empty">Nothing matches “{query.trim()}”.</p>
      )}
    </>
  );
}

/** One docs page, inside the site shell: section tabs, the page, and "On this page" on the right. */
export function DocsPage({ slug }: { slug: string }) {
  const page = DOC_PAGES.find((item) => item.slug === slug) ?? DOC_PAGES[0];
  const index = DOC_PAGES.indexOf(page);
  const prev = index > 0 ? DOC_PAGES[index - 1] : null;
  const next = index < DOC_PAGES.length - 1 ? DOC_PAGES[index + 1] : null;
  const headings = useMemo(() => docHeadings(page), [page]);
  const ids = useMemo(() => {
    const seen = new Map<string, number>();
    return page.blocks.map((block) => ("h2" in block ? headingId(block.h2, seen) : undefined));
  }, [page]);

  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (event.target as HTMLElement | null)?.isContentEditable) return;
      event.preventDefault();
      document.getElementById("dc-search")?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      const main = document.getElementById("dc-main");
      if (!main) return;
      const top = main.getBoundingClientRect().top + window.scrollY;
      const height = main.scrollHeight - window.innerHeight;
      const value = height > 0 ? Math.min(1, Math.max(0, (window.scrollY - top + 80) / height)) : 0;
      setProgress(value);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [page.slug]);

  // Highlight the heading being read in "On this page".
  useEffect(() => {
    const els = headings.map((h) => document.getElementById(h.id)).filter((el): el is HTMLElement => Boolean(el));
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-80px 0px -65% 0px" },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [headings]);

  return (
    <AppShell active="docs">
    <div className="dc dc-in-shell">
      <a className="lp-skip" href="#dc-main">
        Skip to content
      </a>
      <div className="dc-progress" aria-hidden="true">
        <span style={{ transform: `scaleX(${progress})` }} />
      </div>
      <div className="dc-tabs-bar">
        <div className="dc-tabs-head">
          <label className="dc-search">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              id="dc-search"
              type="search"
              placeholder="Search docs"
              aria-label="Search docs"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <kbd className="dc-search-kbd">/</kbd>
          </label>
        </div>
        <DocTabs current={page} query={query} />
      </div>

      <div className="dc-body">
        <main id="dc-main" className="dc-main">
          <article className="dc-article">
            <header className="dc-hero">
              <h1 className="dc-docs-title">{page.title}</h1>
              <p className="dc-lede">{page.summary}</p>
            </header>
            <div className="dc-content">
              {page.blocks.map((block, i) => (
                <Fragment key={i}>
                  <Block block={block} id={ids[i]} />
                </Fragment>
              ))}
            </div>
            <nav className="dc-pager" aria-label="Previous and next page">
              {prev ? (
                <a className="dc-prev" href={docHref(prev)} aria-label={`Previous: ${prev.slug === "" ? "Introduction" : prev.title}`}>
                  <span className="dc-pager-arrow" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M15 6l-6 6 6 6" />
                    </svg>
                  </span>
                  <strong className="dc-pager-title">{prev.slug === "" ? "Introduction" : prev.title}</strong>
                </a>
              ) : (
                <span className="dc-pager-empty" aria-hidden="true" />
              )}
              {next ? (
                <a className="dc-next" href={docHref(next)} aria-label={`Next: ${next.title}`}>
                  <strong className="dc-pager-title">{next.title}</strong>
                  <span className="dc-pager-arrow" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </span>
                </a>
              ) : null}
            </nav>
          </article>

          {headings.length > 1 ? (
            <aside className="dc-toc" aria-label="On this page">
              <p className="dc-group-title">On this page</p>
              <ul>
                {headings.map((h) => (
                  <li key={h.id}>
                    <a href={`#${h.id}`} aria-current={active === h.id ? "location" : undefined}>
                      {h.text}
                    </a>
                  </li>
                ))}
              </ul>
            </aside>
          ) : null}
        </main>
      </div>
    </div>
    </AppShell>
  );
}
