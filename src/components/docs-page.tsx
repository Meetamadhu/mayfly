"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { LandingFooter, SiteHeader } from "@/components/landing";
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

function Sidebar({ current, query, onNavigate }: { current: string; query: string; onNavigate?: () => void }) {
  const q = query.trim().toLowerCase();
  const matches = (page: DocPage) => !q || docText(page).toLowerCase().includes(q);
  const shown = DOC_SECTIONS.map((section) => ({ section, pages: DOC_PAGES.filter((page) => page.section === section && matches(page)) })).filter(
    (group) => group.pages.length > 0,
  );
  if (!shown.length) return <p className="dc-empty">Nothing matches “{query.trim()}”.</p>;
  return (
    <>
      <p className="dc-side-label">Browse</p>
      {shown.map((group) => (
        <div className="dc-group" key={group.section}>
          <p className="dc-group-title">{group.section}</p>
          <ul>
            {group.pages.map((page) => (
              <li key={page.slug}>
                <a href={docHref(page)} aria-current={page.slug === current ? "page" : undefined} onClick={onNavigate}>
                  {page.slug === "" ? "Introduction" : page.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/** One docs page: top bar, sections on the left, the page, and "On this page" on the right. */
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

  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [progress, setProgress] = useState(0);
  // On phones the page list slides in just under the docs bar, which sits lower when the site header is in view.
  const [sideTop, setSideTop] = useState<number | null>(null);

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    let cancelled = false;
    // Signed in either way counts: a client account, or the admin token.
    fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { user?: unknown } | null) => {
        if (!cancelled && body?.user) setSignedIn(true);
      })
      .catch(() => {});
    fetch("/api/admin/session", { credentials: "include", cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { signedIn?: unknown } | null) => {
        if (!cancelled && body?.signedIn === true) setSignedIn(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const bar = document.querySelector(".dc-top");
    const place = () => setSideTop(bar ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : null);
    place();
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [menuOpen]);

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

  function chooseTheme(next: "light" | "dark") {
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("mayfly-theme", next);
    } catch {
      // Storage can be blocked. The choice still applies to this page.
    }
    setTheme(next);
  }

  return (
    <div className="dc">
      <a className="lp-skip" href="#dc-main">
        Skip to content
      </a>
      <SiteHeader offHome session={{ admin: false, user: signedIn }} theme={theme} onTheme={chooseTheme} />
      <div className="dc-progress" aria-hidden="true">
        <span style={{ transform: `scaleX(${progress})` }} />
      </div>
      <div className="dc-top" role="region" aria-label="Docs pages and search">
        <div className="dc-top-inner">
          <button
            type="button"
            className="dc-menu-btn"
            aria-label={menuOpen ? "Close pages" : "Pages"}
            aria-expanded={menuOpen}
            aria-controls="dc-side"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              {menuOpen ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
          <a className="dc-brand-docs" href="/docs">
            Docs
          </a>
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
              onChange={(event) => {
                setQuery(event.target.value);
                if (event.target.value && window.matchMedia("(max-width: 900px)").matches) setMenuOpen(true);
              }}
            />
            <kbd className="dc-search-kbd">/</kbd>
          </label>
        </div>
      </div>

      <div className="dc-body">
        <nav
          id="dc-side"
          className={`dc-side${menuOpen ? " dc-side-open" : ""}`}
          aria-label="Docs pages"
          style={menuOpen && sideTop !== null ? { top: sideTop } : undefined}
        >
          <Sidebar current={page.slug} query={query} onNavigate={() => setMenuOpen(false)} />
        </nav>
        {menuOpen ? <button
            type="button"
            className="dc-scrim"
            aria-label="Close pages"
            style={sideTop !== null ? { top: sideTop } : undefined}
            onClick={() => setMenuOpen(false)}
          /> : null}

        <main id="dc-main" className="dc-main">
          <article className="dc-article">
            <header className="dc-hero">
              <p className="dc-crumb">{page.section}</p>
              <h1>{page.title}</h1>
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
            <p className="dc-help">
              Something missing or unclear?{" "}
              <a href="/contact" target="_blank" rel="noopener">
                Tell us
              </a>
              .
            </p>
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
      <LandingFooter signedIn={signedIn} />
    </div>
  );
}
