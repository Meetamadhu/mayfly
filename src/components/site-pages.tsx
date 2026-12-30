import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { AppShell, type AppPage } from "@/components/app-shell";
import { CardStack } from "@/components/card-stack";
import { RichText } from "@/components/rich-text";
import { ApplyForm, type Applicant } from "@/components/site-apply-form";
import { JobApply } from "@/components/site-job-apply";
import { ADMIN_COOKIE, sessionIsValid } from "@/lib/admin";
import { USER_COOKIE, userIdFromSession } from "@/lib/accounts";
import { mediaUrl } from "@/lib/rich-text";
import { SHARE_IMAGE } from "@/lib/social";
import { ROLE_USES, TEAM_USES, type UseCase } from "@/lib/use-cases";
import { loadSite } from "@/lib/site-store";
import { loadState } from "@/lib/store";
import {
  canEditCollection,
  defaultLegal,
  defaultPages,
  formatDay,
  pageFields,
  parseVideo,
  postDate,
  videoEmbedUrl,
  type CollectionKey,
  type Item,
  type LegalKey,
  type PageKey,
  type PublicSite,
} from "@/lib/site-content";

/**
 * The website's own pages (About us, Services, Blog, Careers, Clients, Testimonials, FAQs, Privacy and Terms), all
 * drawn from the content edited in Admin → Website. Server components: the content arrives with the page, so
 * search engines read it and nothing flashes in later. CSS prefix `ws-`.
 */

const text = (value: unknown) => (typeof value === "string" ? value : "");

const SHELL_PAGES: Record<string, AppPage> = {
  about: "about",
  services: "services",
  blog: "blog",
  post: "blog",
  careers: "careers",
  job: "careers",
  clients: "clients",
  testimonials: "testimonials",
  faq: "faq",
  privacy: "legal",
  terms: "legal",
};

/** Inside the site shell (header and footer), like Contact us and Pricing. */
export function SiteFrame({ children, page }: { children: ReactNode; page?: string }) {
  return (
    <AppShell active={(page && SHELL_PAGES[page]) || "home"}>
      <div className="lp ws-page ws-in-shell" data-page={page}>
        {children}
      </div>
    </AppShell>
  );
}

function Picture({ file, alt, className }: { file: unknown; alt: string; className?: string }) {
  if (typeof file !== "string" || !file) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={mediaUrl(file)} alt={alt} loading="lazy" />;
}

export function PageHero({ page, kicker, children, aside }: { page: Record<string, unknown>; kicker?: ReactNode; children?: ReactNode; aside?: ReactNode }) {
  const banner = text(page.banner);
  return (
    <header className="ws-hero" data-banner={banner ? "1" : undefined}>
      {banner ? <Picture className="ws-hero-banner" file={banner} alt="" /> : null}
      <div className="ws-hero-inner" data-aside={aside ? "1" : undefined}>
        <div className="ws-hero-text">
          {kicker ? <p className="lp-kicker ws-kicker">{kicker}</p> : null}
          <h1 id="ws-title">{text(page.title)}</h1>
          {text(page.intro) ? <p className="ws-lede">{text(page.intro)}</p> : null}
          {children}
        </div>
        {aside ? <div className="ws-hero-aside">{aside}</div> : null}
      </div>
    </header>
  );
}

export function VideoEmbed({ url, title }: { url: unknown; title: string }) {
  const video = parseVideo(url);
  if (!video) return null;
  return (
    <div className="ws-video">
      <iframe
        src={videoEmbedUrl(video)}
        title={title}
        loading="lazy"
        allow="encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
      />
    </div>
  );
}

const PUBLISH: Partial<Record<CollectionKey, { hash: string; where: string }>> = {
  services: { hash: "services", where: "Services and products" },
  posts: { hash: "blog", where: "Blog" },
  jobs: { hash: "careers", where: "Careers" },
  clients: { hash: "clients", where: "Clients and partners" },
  testimonials: { hash: "testimonials", where: "Testimonials" },
  faqs: { hash: "faq", where: "FAQs" },
};

/** True when this visitor can add the missing entries in Admin → Website. Everyone else sees only the public sentence. */
async function canPublish(key: CollectionKey) {
  try {
    await loadState();
    const jar = await cookies();
    const token = (process.env["MAYFLY_ADMIN_TOKEN"] ?? "").trim();
    if (token && sessionIsValid(jar.get(ADMIN_COOKIE)?.value ?? "", token)) return true;
    const userId = userIdFromSession(jar.get(USER_COOKIE)?.value ?? "");
    if (!userId) return false;
    const staff = (await loadSite()).staff.find((item) => item.userId === userId);
    if (!staff) return false;
    return canEditCollection({ admin: false, role: staff.role, label: staff.role, userId }, key);
  } catch {
    return false;
  }
}

/** The signed-in person, for a job's application form. Null for visitors, who sign up before applying. */
async function currentApplicant(): Promise<Applicant | null> {
  try {
    const state = await loadState();
    const userId = userIdFromSession((await cookies()).get(USER_COOKIE)?.value ?? "");
    const user = userId ? state.users?.find((item) => item.id === userId) : undefined;
    return user ? { name: user.name ?? "", email: user.email ?? "" } : null;
  } catch {
    return null;
  }
}

async function Empty({ collection, children }: { collection?: CollectionKey; children: ReactNode }) {
  const place = collection ? PUBLISH[collection] : undefined;
  const hint = Boolean(place && collection && (await canPublish(collection)));
  return (
    <div className="ws-empty">
      <p>{children}</p>
      {hint && place ? (
        <p>
          <a href={`/admin/website#${place.hash}`}>Publish this in Admin → Website</a>, on {place.where}. Turn on Show on the website.
        </p>
      ) : null}
    </div>
  );
}

/** Above the use cases on Clients and Testimonials: says there are no entries yet, with the publish hint for editors. */
async function UseCasesNote({ collection, children }: { collection: CollectionKey; children: ReactNode }) {
  const place = PUBLISH[collection];
  const hint = Boolean(place && (await canPublish(collection)));
  return (
    <div className="ws-uses-note">
      <p>{children}</p>
      {hint && place ? (
        <p>
          <a href={`/admin/website#${place.hash}`}>Publish this in Admin → Website</a>, on {place.where}. Turn on Show on the website.
        </p>
      ) : null}
    </div>
  );
}

function Cta({ title, text: body, href = "/contact", label = "Contact us" }: { title: string; text: string; href?: string; label?: string }) {
  return (
    <section className="ws-cta" aria-label={title}>
      <div>
        <h2>{title}</h2>
        <p>{body}</p>
      </div>
      <a className="lp-btn lp-btn-lg" href={href}>
        {label}
      </a>
    </section>
  );
}

function Stars({ rating }: { rating: unknown }) {
  const n = typeof rating === "number" ? rating : 0;
  if (!n) return null;
  return (
    <p className="ws-stars" aria-label={`Rated ${n} out of 5`}>
      {"★★★★★".slice(0, n)}
      <span aria-hidden="true">{"★★★★★".slice(n)}</span>
    </p>
  );
}

// ---------- About us ----------

/** The About page's tabs. Mission, vision and values share one section, and so do approach and commitment. */
const ABOUT_SECTIONS = [
  { href: "#ws-intro", label: "Company" },
  { href: "#ws-story", label: "Story" },
  { href: "#ws-mission", label: "Mission and values" },
  { href: "#ws-usp", label: "Why Mayfly" },
  { href: "#ws-team", label: "Leadership" },
  { href: "#ws-achievements", label: "Milestones" },
  { href: "#ws-approach", label: "Approach" },
] as const;

const ABOUT_FACTS = [
  { label: "For teams on GitHub", text: "A live preview of each pull request, with one link on the pull request." },
  { label: "Sleeps when idle", text: "When nobody has visited for a while, the preview stops. Sleeping time is not billed." },
  { label: "From ₹1.50 an awake hour", text: "Small is ₹1.50, Standard is ₹3, and Large is ₹6, billed by the second." },
  { label: "Sandbox, no card", text: "One project, free, with 30 awake hours a month." },
] as const;

/** Picture cards beside the page title. The alt text says what each card shows. */
const ABOUT_CARDS = [
  { src: "/media/about/sleep-and-wake.webp", alt: "How sleep and wake actually work: a pull request becomes a preview, and the preview goes to sleep." },
  { src: "/media/about/two-states-one-link.webp", alt: "Two states, one link: an active preview sleeps after an idle timeout, and a visit wakes it again." },
  { src: "/media/about/pay-for-minutes.webp", alt: "The result: you pay for minutes, not days." },
] as const;

const PRODUCT_JOURNEY = [
  { when: "On the pull request", title: "A preview link", text: "Mayfly builds the pull request and posts one link, kept up to date when new commits are pushed." },
  { when: "While people look", title: "The preview is awake", text: "Reviewers, designers and testers open the link and click through the change." },
  { when: "When nobody visits", title: "The preview sleeps", text: "When nobody has visited for a while, the preview stops. The link stays the same." },
  { when: "When the work ends", title: "The preview is removed", text: "Merge or close the pull request and the preview is deleted." },
] as const;

export function AboutPage({ site }: { site: PublicSite }) {
  const page = site.pages.about;
  const values = Array.isArray(page.values) ? (page.values as string[]) : [];
  const achievements = site.milestones.filter((m) => m.achievement === true);
  const partners = site.clients.filter((client) => client.sample !== true);
  return (
    <SiteFrame page="about">
      <PageHero
        page={page}
        kicker="About us"
        aside={
          <CardStack cards={ABOUT_CARDS} label="How sleep and wake work" />
        }
      >
        <div className="ws-hero-actions">
          <a className="lp-btn lp-btn-lg" href="/signin?tab=signup">
            Start free
          </a>
          <a className="lp-btn-ghost lp-btn-lg" href="/contact">
            Contact us
          </a>
        </div>
      </PageHero>
      <div className="ws-body">
        <nav className="ws-about-nav" aria-label="About Mayfly">
          {ABOUT_SECTIONS.map((section) => (
            <a key={section.href} href={section.href}>
              {section.label}
            </a>
          ))}
        </nav>

        {text(page.introduction) ? (
          <section className="ws-section ws-split" id="ws-intro" aria-labelledby="ws-intro-title">
            <h2 id="ws-intro-title">Company introduction</h2>
            <div>
              <RichText source={page.introduction} />
              <ul className="ws-about-facts">
                {ABOUT_FACTS.map((fact) => (
                  <li key={fact.label}>
                    <strong>{fact.label}</strong>
                    <span>{fact.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}

        {text(page.story) ? (
          <section className="ws-section ws-split" id="ws-story" aria-labelledby="ws-story">
            <h2 id="ws-story">Our story and journey</h2>
            <div>
              <RichText source={page.story} />
              {site.milestones.length ? (
                <ol className="ws-timeline">
                  {site.milestones.map((item) => (
                    <li key={item.id}>
                      <span className="ws-when">{text(item.when)}</span>
                      <div>
                        <h3>{text(item.title)}</h3>
                        {text(item.text) ? <p>{text(item.text)}</p> : null}
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <ol className="ws-timeline">
                  {PRODUCT_JOURNEY.map((item) => (
                    <li key={item.title}>
                      <span className="ws-when">{item.when}</span>
                      <div>
                        <h3>{item.title}</h3>
                        <p>{item.text}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        ) : null}

        {text(page.mission) || text(page.vision) || values.length ? (
          <section className="ws-section" id="ws-mission" aria-labelledby="ws-mission-title">
            <span id="ws-values" className="ws-anchor" aria-hidden="true" />
            <h2 id="ws-mission-title">Mission, vision and values</h2>
            {text(page.mission) || text(page.vision) ? (
              <div className="ws-pair">
                {text(page.mission) ? (
                  <article className="ws-card ws-card-accent">
                    <h3>Our mission</h3>
                    <p>{text(page.mission)}</p>
                  </article>
                ) : null}
                {text(page.vision) ? (
                  <article className="ws-card ws-card-accent">
                    <h3>Our vision</h3>
                    <p>{text(page.vision)}</p>
                  </article>
                ) : null}
              </div>
            ) : null}
            {values.length ? (
              <>
                <h3 className="ws-subhead">Our core values</h3>
                <ul className="ws-ticks">
                  {values.map((value) => (
                    <li key={value}>{value}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        ) : null}

        {page.video ? (
          <section className="ws-section" aria-label="Video">
            <VideoEmbed url={page.video} title={`${text(page.title)} video`} />
          </section>
        ) : null}

        {text(page.usp) ? (
          <section className="ws-section ws-split" id="ws-usp" aria-labelledby="ws-usp-title">
            {/* Old links to "What we do" land here; the services themselves are on the Services page. */}
            <span id="ws-work" className="ws-anchor" aria-hidden="true" />
            <h2 id="ws-usp-title">Why teams choose Mayfly</h2>
            <div>
              <RichText source={page.usp} />
              <p>
                <a href="/services">See our services</a>
              </p>
            </div>
          </section>
        ) : null}

        <section className="ws-section" id="ws-team" aria-labelledby="ws-team-title">
          <h2 id="ws-team-title">Leadership and management</h2>
          <img
            className="ws-about-lead-photo"
            src="/media/about-leadership.jpg"
            alt="People reviewing a website preview together"
            width={1280}
            height={720}
          />
          {site.team.length ? (
            <ul className="ws-grid ws-team">
              {site.team.map((person) => (
                <li key={person.id} className="ws-card ws-person">
                  {person.photo ? <Picture className="ws-person-photo" file={person.photo} alt={text(person.name)} /> : <span className="ws-person-initial" aria-hidden="true">{text(person.name).slice(0, 1)}</span>}
                  <h3>{text(person.name)}</h3>
                  <p className="ws-muted">{text(person.role)}</p>
                  {text(person.bio) ? <p>{text(person.bio)}</p> : null}
                  {text(person.linkedin) ? (
                    <a href={text(person.linkedin)} target="_blank" rel="noopener noreferrer">
                      LinkedIn
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="ws-about-note">
              Leadership profiles and photographs are published here when they are ready. To speak with the team, use{" "}
              <a href="/contact">Contact us</a>.
            </p>
          )}
        </section>

        <section className="ws-section" id="ws-achievements" aria-labelledby="ws-achievements-title">
          <h2 id="ws-achievements-title">Achievements and milestones</h2>
          {achievements.length ? (
            <ul className="ws-grid ws-achievements">
              {achievements.map((item) => (
                <li key={item.id} className="ws-card">
                  <p className="ws-muted">{text(item.when)}</p>
                  <h3>{text(item.title)}</h3>
                  {text(item.text) ? <p>{text(item.text)}</p> : null}
                </li>
              ))}
            </ul>
          ) : (
            <ul className="ws-grid ws-achievements">
              <li className="ws-card">
                <h3>A preview on the pull request</h3>
                <p>Each preview gets its own link, posted on the pull request and kept up to date.</p>
              </li>
              <li className="ws-card">
                <h3>Sleep, wake, and removal</h3>
                <p>A preview sleeps when nobody visits, wakes on the next visit, and is removed when the pull request closes.</p>
              </li>
              <li className="ws-card">
                <h3>Pay for awake hours</h3>
                <p>Billing is by the second while a preview is awake. Prices are in Indian rupees and paid through Razorpay.</p>
              </li>
            </ul>
          )}
          {partners.length ? (
            <ul className="ws-about-partners">
              {partners.map((partner) => (
                <li key={partner.id}>
                  {partner.logo ? <Picture className="ws-about-logo" file={partner.logo} alt={text(partner.name)} /> : <span>{text(partner.name)}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="ws-about-note">
              Client and partner names are listed when those teams agree to be shown. Partnership enquiries go through{" "}
              <a href="/contact">Contact us</a>.
            </p>
          )}
        </section>

        {text(page.approach) || text(page.future) ? (
          <section className="ws-section" id="ws-approach" aria-labelledby="ws-approach-title">
            <span id="ws-future" className="ws-anchor" aria-hidden="true" />
            <h2 id="ws-approach-title">How we work and what comes next</h2>
            <div className="ws-pair">
              {text(page.approach) ? (
                <article className="ws-card">
                  <h3>Our business approach</h3>
                  <RichText source={page.approach} />
                </article>
              ) : null}
              {text(page.future) ? (
                <article className="ws-card">
                  <h3>Future goals and commitment</h3>
                  <RichText source={page.future} />
                </article>
              ) : null}
            </div>
          </section>
        ) : null}

        <Cta
          title="Let's Build Something Great Together"
          text="Start with one project, or tell us about your team and repositories. We would like to hear from you."
          href="/signin?tab=signup"
          label="Start free"
        />
      </div>
    </SiteFrame>
  );
}

// ---------- Services and products ----------

/** Mayfly's own review page, shown on the previews card until an editor picks a picture for it. */
function ReviewShot() {
  const alt = "Mayfly's review page: a pull request's preview with numbered pins on it, and the reviewers' comments beside it.";
  return (
    <div className="ws-service-shot">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="lp-shot-img lp-shot-img-light" src="/screens/review-light.webp" width={1600} height={760} alt={alt} loading="lazy" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="lp-shot-img lp-shot-img-dark" src="/screens/review-dark.webp" width={1600} height={760} alt={alt} loading="lazy" />
    </div>
  );
}

export function ServicesPage({ site }: { site: PublicSite }) {
  const page = site.pages.services;
  return (
    <SiteFrame page="services">
      <PageHero page={page} kicker="What we offer">
        <div className="ws-hero-actions">
          <a className="lp-btn lp-btn-lg" href="/signin?tab=signup">
            Start free
          </a>
          <a className="lp-btn-ghost lp-btn-lg" href="/pricing">
            See pricing
          </a>
        </div>
      </PageHero>
      <div className="ws-body">
        {site.services.length ? (
          <div className="ws-services">
            {site.services.map((service) => {
              const features = Array.isArray(service.features) ? (service.features as string[]) : [];
              return (
                <article key={service.id} id={text(service.slug)} className="ws-card ws-service">
                  {service.image ? (
                    <Picture className="ws-service-img" file={service.image} alt="" />
                  ) : service.id === "svc-previews" ? (
                    <ReviewShot />
                  ) : null}
                  <div className="ws-service-copy">
                    <h2>{text(service.name)}</h2>
                    <p className="ws-lede-sm">{text(service.summary)}</p>
                    <RichText source={service.body} />
                    {features.length ? (
                      <ul className="ws-ticks">
                        {features.map((feature) => (
                          <li key={feature}>{feature}</li>
                        ))}
                      </ul>
                    ) : null}
                    {/* No price and no button: no footer, so the card doesn't end in an empty divider. */}
                    {text(service.priceNote) || text(service.ctaHref) ? (
                      <div className="ws-service-foot">
                        {text(service.priceNote) ? <p className="ws-price">{text(service.priceNote)}</p> : null}
                        {text(service.ctaHref) ? (
                          <a className="lp-btn" href={text(service.ctaHref)}>
                            {text(service.ctaLabel) || "Find out more"}
                          </a>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <Empty collection="services">Our services are being updated. Contact us to hear what we can do for you.</Empty>
        )}
        <Cta title="Not sure what fits?" text="Tell us about your team and projects, and we'll suggest a plan." />
      </div>
    </SiteFrame>
  );
}

// ---------- Blog ----------

const CATEGORY_LABELS: Record<string, string> = { article: "Article", news: "Company news", announcement: "Announcement", industry: "Industry update" };

function PostCard({ post }: { post: Item }) {
  return (
    <li className="ws-card ws-post-card">
      <a href={`/blog/${text(post.slug)}`} className="ws-post-link">
        {post.cover ? <Picture className="ws-post-cover" file={post.cover} alt="" /> : <span className="ws-post-cover ws-post-cover-blank" aria-hidden="true" />}
        {post.sample ? <span className="ws-sample">Sample post, not a real article</span> : null}
        <span className="ws-post-meta">
          {CATEGORY_LABELS[text(post.category)] ?? "Article"} · <time dateTime={postDate(post)}>{formatDay(postDate(post))}</time>
        </span>
        <h2>{text(post.title)}</h2>
        <p>{text(post.summary)}</p>
        <span className="ws-more">Read more</span>
      </a>
    </li>
  );
}

export function BlogPage({ site, kind }: { site: PublicSite; kind: string | null }) {
  const page = site.pages.blog;
  const kinds = Object.keys(CATEGORY_LABELS).filter((key) => site.posts.some((post) => post.category === key));
  const posts = kind ? site.posts.filter((post) => post.category === kind) : site.posts;
  return (
    <SiteFrame page="blog">
      <PageHero page={page} kicker="Blog and insights" />
      <div className="ws-body">
        {kinds.length > 1 ? (
          <nav className="ws-chips" aria-label="Kinds of post">
            <a href="/blog" aria-current={!kind ? "page" : undefined}>
              All
            </a>
            {kinds.map((key) => (
              <a key={key} href={`/blog?kind=${key}`} aria-current={kind === key ? "page" : undefined}>
                {CATEGORY_LABELS[key]}
              </a>
            ))}
          </nav>
        ) : null}
        {posts.length ? (
          <ul className="ws-grid ws-posts">
            {posts.map((post) => (
              <PostCard key={post.id} post={post} />
            ))}
          </ul>
        ) : (
          <Empty collection={kind ? undefined : "posts"}>No posts yet. Check back soon for product news and how-tos.</Empty>
        )}
      </div>
    </SiteFrame>
  );
}

export function BlogPostPage({ site, post }: { site: PublicSite; post: Item }) {
  const more = site.posts.filter((other) => other.id !== post.id).slice(0, 3);
  return (
    <SiteFrame page="post">
      <article className="ws-article">
        <header className="ws-article-head">
          <a className="ws-back" href="/blog">
            ← All posts
          </a>
          {post.sample ? <p className="ws-sample">Sample post, not a real article</p> : null}
          <p className="ws-post-meta">
            {CATEGORY_LABELS[text(post.category)] ?? "Article"} · <time dateTime={postDate(post)}>{formatDay(postDate(post))}</time>
            {text(post.author) ? ` · ${text(post.author)}` : ""}
          </p>
          <h1 id="ws-title">{text(post.title)}</h1>
          <p className="ws-lede">{text(post.summary)}</p>
        </header>
        {post.cover ? <Picture className="ws-article-cover" file={post.cover} alt="" /> : null}
        {post.video ? <VideoEmbed url={post.video} title={text(post.title)} /> : null}
        <RichText source={post.body} className="ws-article-body" />
      </article>
      {more.length ? (
        <section className="ws-body" aria-labelledby="ws-more">
          <h2 id="ws-more" className="ws-section-title">
            More from the blog
          </h2>
          <ul className="ws-grid ws-posts">
            {more.map((other) => (
              <PostCard key={other.id} post={other} />
            ))}
          </ul>
        </section>
      ) : null}
    </SiteFrame>
  );
}

// ---------- Careers ----------

const JOB_TYPES: Record<string, string> = { "full-time": "Full time", "part-time": "Part time", internship: "Internship", contract: "Contract" };

function jobFacts(job: Item) {
  return [JOB_TYPES[text(job.type)] ?? "", text(job.team)].filter(Boolean).join(" · ");
}

/** Line icons for the Careers page, drawn in the text colour. */
const CAREER_ICONS = {
  briefcase: "M3 8h18v12H3ZM8 8V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3M3 13h18",
  pin: "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2",
} as const;

function CareerIcon({ name, size = 16 }: { name: keyof typeof CAREER_ICONS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={CAREER_ICONS[name]} />
    </svg>
  );
}

/** Where, how much experience and what it pays. Each shows only when the hiring team filled it in. */
function JobDetails({ job }: { job: Item }) {
  const location = text(job.location);
  const experience = text(job.experience);
  const pay = text(job.pay);
  if (!location && !experience && !pay) return null;
  return (
    <ul className="cr-details">
      {location ? (
        <li>
          <CareerIcon name="pin" />
          <span className="wa-sr">Location: </span>
          {location}
        </li>
      ) : null}
      {experience ? (
        <li>
          <CareerIcon name="clock" />
          <span className="wa-sr">Experience: </span>
          {experience}
        </li>
      ) : null}
      {pay ? (
        <li className="cr-pay">
          <span className="wa-sr">Pay: </span>
          {pay}
        </li>
      ) : null}
    </ul>
  );
}

export async function CareersPage({ site }: { site: PublicSite }) {
  const page = site.pages.careers;
  const applicant = await currentApplicant();
  // Open roles first, then the ones that stopped taking applications.
  const jobs = [...site.jobs].sort((a, b) => Number(b.open === true) - Number(a.open === true));
  const culture = text(page.culture);
  // The page starts with its jobs and has no title block, so the banner is shown whole, next to "Working with us".
  const picture = text(page.banner);
  const steps = (Array.isArray(page.hiring) ? (page.hiring as string[]) : []).map((line) => {
    const [, name, what] = /^([^:]{1,60}):\s+(.+)$/.exec(line) ?? [];
    return name ? { name, what } : { name: line, what: "" };
  });
  return (
    <SiteFrame page="careers">
      <div className="ws-body">
        <h1 className="wa-sr">Careers</h1>
        <section aria-labelledby="ws-openings">
          <h2 id="ws-openings" className={jobs.length ? "cr-section-title" : "wa-sr"}>
            Open roles
          </h2>
          {jobs.length ? (
            <ul className="cr-list">
              {jobs.map((job) => {
                const href = `/careers/${text(job.slug)}`;
                const tags = [text(job.team), JOB_TYPES[text(job.type)] ?? ""].filter(Boolean);
                return (
                  <li key={job.id} className="ws-card cr-job">
                    <div className="cr-job-text">
                      <div className="cr-job-head">
                        <h3>
                          <a href={href}>{text(job.title)}</a>
                        </h3>
                        {tags.map((tag) => (
                          <span key={tag} className="cr-tag">
                            {tag}
                          </span>
                        ))}
                      </div>
                      <p>{text(job.summary)}</p>
                      <JobDetails job={job} />
                    </div>
                    {job.open ? (
                      <JobApply jobId={job.id} title={text(job.title)} href={href} applicant={applicant} />
                    ) : (
                      <span className="cr-closed">Applications closed</span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="cr-none">
              <span className="cr-none-icon">
                <CareerIcon name="briefcase" size={30} />
              </span>
              <h3>No openings right now</h3>
              <Empty collection="jobs">
                You&apos;re welcome to introduce yourself through the <a href="/contact">Contact us</a> page.
              </Empty>
            </div>
          )}
        </section>
        {culture ? (
          <section className="cr-culture" aria-labelledby="ws-culture">
            <div>
              <h2 id="ws-culture">Working with us</h2>
              <RichText source={culture} />
            </div>
            <Picture className="cr-picture" file={picture} alt="" />
          </section>
        ) : (
          <Picture className="cr-picture" file={picture} alt="" />
        )}
        {steps.length ? (
          <section aria-labelledby="ws-hiring">
            <h2 id="ws-hiring" className="cr-section-title">
              How we hire
            </h2>
            <ol className="cr-steps">
              {steps.map((step, index) => (
                <li key={index} className="ws-card">
                  <span className="cr-step-number" aria-hidden="true">
                    {index + 1}
                  </span>
                  <h3>{step.name}</h3>
                  {step.what ? <p>{step.what}</p> : null}
                </li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>
    </SiteFrame>
  );
}

export async function JobPage({ job }: { job: Item }) {
  const applicant = await currentApplicant();
  const applyNext = encodeURIComponent(`/careers/${text(job.slug)}#apply`);
  const closes = text(job.closes);
  return (
    <SiteFrame page="job">
      <article className="ws-article">
        <header className="ws-article-head">
          <a className="ws-back" href="/careers">
            ← All openings
          </a>
          {job.sample ? <p className="ws-sample">Sample opening, not a real job</p> : null}
          <p className="ws-post-meta">{jobFacts(job)}</p>
          <h1 id="ws-title">{text(job.title)}</h1>
          <p className="ws-lede">{text(job.summary)}</p>
          <JobDetails job={job} />
          {closes && job.open ? <p className="ws-muted">Applications close on {formatDay(closes)}.</p> : null}
        </header>
        <RichText source={job.body} className="ws-article-body" />
        <section className="ws-apply" id="apply" aria-labelledby="ws-apply-title">
          <h2 id="ws-apply-title">Apply for this job</h2>
          {job.sample ? (
            <p>This is a sample opening, so it doesn&apos;t take applications. You&apos;re welcome to introduce yourself through the Contact us page.</p>
          ) : job.open && applicant ? (
            <ApplyForm jobId={job.id} applicant={applicant} />
          ) : job.open ? (
            <>
              <p>Create a free account to apply. You&apos;ll come straight back to the form.</p>
              <div className="cr-join">
                <a className="lp-btn" href={`/signin?tab=signup&next=${applyNext}`}>
                  Sign up to apply
                </a>
                <p>
                  Already have an account? <a href={`/signin?next=${applyNext}`}>Sign in</a>
                </p>
              </div>
            </>
          ) : (
            <p>This job isn&apos;t taking applications any more. See the other openings on the Careers page.</p>
          )}
        </section>
      </article>
    </SiteFrame>
  );
}

// ---------- Clients and partners ----------

const KIND_TITLES: Record<string, string> = { client: "Clients", partner: "Business partners", alliance: "Strategic alliances", collaboration: "Collaborations" };

/** Up to two initials from a name, for a client without a logo: "Example Labs (sample)" → "EL". */
function monogram(name: string) {
  const words = name.replace(/\(.*?\)/g, " ").split(/\s+/).filter((word) => /^[\p{L}\p{N}]/u.test(word));
  return (words.slice(0, 2).map((word) => [...word][0]).join("") || "?").toUpperCase();
}

/** What Clients and Testimonials say about themselves while they show use cases instead of real entries. */
const USE_CASE_PAGES = {
  clients: {
    title: "Who Mayfly is for",
    intro: "The kinds of teams that can use it, and what for.",
    description: "How startups, agencies, product teams and side projects can use Mayfly.",
  },
  testimonials: {
    title: "What you can do with Mayfly",
    intro: "How each person on a team can use a preview.",
    description: "How developers, designers, testers, product managers and clients can use Mayfly's previews.",
  },
};

/**
 * The page's own words, except that starting text about clients or reviews ("What our customers say") isn't true
 * until there is one, so the use case wording takes its place. Anything written in Admin is kept as it is.
 */
function pageWords(site: PublicSite, key: PageKey): Record<string, unknown> {
  const page = site.pages[key];
  if ((key !== "clients" && key !== "testimonials") || site[key].length) return page;
  const start = defaultPages()[key];
  const words = Object.entries(USE_CASE_PAGES[key]).filter(([field]) => text(page[field]) === text(start[field]));
  return { ...page, ...Object.fromEntries(words) };
}

function UseCases({ items }: { items: UseCase[] }) {
  return (
    <ul className="ws-grid ws-uses">
      {items.map((item) => (
        <li key={item.title} className="ws-card ws-use">
          <h2>{item.title}</h2>
          <p>{item.text}</p>
          <a href={item.href}>
            {item.feature}
            <span className="visually-hidden"> ({item.title})</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function ClientsPage({ site }: { site: PublicSite }) {
  const page = pageWords(site, "clients");
  const groups = Object.keys(KIND_TITLES)
    .map((kind) => ({ kind, items: site.clients.filter((c) => (text(c.kind) || "client") === kind) }))
    .filter((group) => group.items.length);
  return (
    <SiteFrame page="clients">
      <PageHero page={page} kicker={site.clients.length ? "Clients and partners" : "Use cases"} />
      <div className="ws-body">
        {groups.length ? (
          groups.map((group) => (
            <section key={group.kind} className="ws-section" aria-labelledby={`ws-${group.kind}`}>
              <h2 id={`ws-${group.kind}`}>{KIND_TITLES[group.kind]}</h2>
              <ul className="ws-grid ws-logos">
                {group.items.map((client) => {
                  const inner = (
                    <>
                      {client.sample ? <span className="ws-sample">{`Sample, not a real ${client.kind === "client" || !client.kind ? "client" : "partner"}`}</span> : null}
                      {client.logo ? (
                        <Picture className="ws-logo" file={client.logo} alt={`${text(client.name)} logo`} />
                      ) : (
                        // No logo yet: a small monogram, so the name isn't shown twice.
                        <span className="ws-logo ws-logo-initial" aria-hidden="true">
                          {monogram(text(client.name))}
                        </span>
                      )}
                      <h3>{text(client.name)}</h3>
                      {text(client.blurb) ? <p>{text(client.blurb)}</p> : null}
                    </>
                  );
                  return (
                    <li key={client.id} className="ws-card ws-logo-card">
                      {text(client.url) ? (
                        <a href={text(client.url)} target="_blank" rel="noopener noreferrer">
                          {inner}
                        </a>
                      ) : (
                        inner
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        ) : (
          <section className="ws-section" aria-label="Use cases by team">
            <UseCasesNote collection="clients">
              Mayfly is in early access. Clients and partners will be listed here as they join. <a href="/contact">Become the first</a>
            </UseCasesNote>
            <UseCases items={TEAM_USES} />
          </section>
        )}
        <Cta title="Partner with us" text="Agencies, cloud providers and dev-tool makers: let's talk about working together." />
      </div>
    </SiteFrame>
  );
}

// ---------- Testimonials ----------

export function QuoteCard({ item }: { item: Item }) {
  return (
    <figure className="ws-card ws-quote" data-sample={item.sample ? "1" : undefined}>
      {item.sample ? <p className="ws-sample">Sample review, not a real customer</p> : null}
      <Stars rating={item.rating} />
      <blockquote>“{text(item.quote)}”</blockquote>
      <figcaption>
        {item.photo ? <Picture className="ws-quote-photo" file={item.photo} alt="" /> : null}
        <span>
          <strong>{text(item.name)}</strong>
          {[text(item.role), text(item.company)].filter(Boolean).length ? <small>{[text(item.role), text(item.company)].filter(Boolean).join(", ")}</small> : null}
        </span>
      </figcaption>
    </figure>
  );
}

export function TestimonialsPage({ site }: { site: PublicSite }) {
  const page = pageWords(site, "testimonials");
  // Samples never count toward the average.
  const rated = site.testimonials.filter((t) => typeof t.rating === "number" && t.sample !== true);
  const average = rated.length ? rated.reduce((sum, t) => sum + Number(t.rating), 0) / rated.length : 0;
  const stories = site.testimonials.filter((t) => text(t.story));
  return (
    <SiteFrame page="testimonials">
      <PageHero page={page} kicker={site.testimonials.length ? "Testimonials" : "Use cases"}>
        {rated.length ? (
          <p className="ws-average">
            <strong>{average.toFixed(1)}</strong> out of 5 from {rated.length} {rated.length === 1 ? "review" : "reviews"}
          </p>
        ) : null}
      </PageHero>
      <div className="ws-body">
        {site.testimonials.length ? (
          <div className="ws-grid ws-quotes">
            {site.testimonials.map((item) => (
              <QuoteCard key={item.id} item={item} />
            ))}
          </div>
        ) : (
          <section className="ws-section" aria-label="Use cases by role">
            <UseCasesNote collection="testimonials">
              Mayfly is in early access, so there are no customer reviews yet. Using it already? <a href="/contact">Write the first review</a>
            </UseCasesNote>
            <UseCases items={ROLE_USES} />
          </section>
        )}
        {stories.length ? (
          <section className="ws-section" aria-labelledby="ws-stories">
            <h2 id="ws-stories">Success stories</h2>
            {stories.map((item) => (
              <article key={item.id} className="ws-card ws-story">
                {item.sample ? <p className="ws-sample">Sample story</p> : null}
                <h3>
                  {text(item.company) || text(item.name)}
                </h3>
                <RichText source={item.story} />
              </article>
            ))}
          </section>
        ) : null}
        <Cta title="Share your experience" text="Tell us how Mayfly works for your team." label="Write to us" />
      </div>
    </SiteFrame>
  );
}

// ---------- FAQs ----------

function topicSlug(topic: string, index: number) {
  const slug = topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `faq-${slug || index}`;
}

export function FaqList({ faqs }: { faqs: Item[] }) {
  return (
    <div className="ws-faq">
      {faqs.map((faq) => (
        <details key={faq.id}>
          <summary>
            <span>{text(faq.question)}</span>
          </summary>
          <RichText source={faq.answer} />
        </details>
      ))}
    </div>
  );
}

export function FaqPage({ site }: { site: PublicSite }) {
  const page = site.pages.faq;
  const topics: string[] = [];
  for (const faq of site.faqs) {
    const topic = text(faq.category) || "General";
    if (!topics.includes(topic)) topics.push(topic);
  }
  const groups = topics.map((topic, index) => ({
    topic,
    id: topicSlug(topic, index),
    faqs: site.faqs.filter((faq) => (text(faq.category) || "General") === topic),
  }));
  return (
    <SiteFrame page="faq">
      <PageHero page={page} kicker="FAQs">
        {groups.length > 1 ? (
          <nav className="ws-faq-jumps" aria-label="Topics">
            {groups.map((group) => (
              <a key={group.id} href={`#${group.id}`}>
                {group.topic}
                <span>{group.faqs.length}</span>
              </a>
            ))}
          </nav>
        ) : null}
      </PageHero>
      <div className="ws-body ws-narrow ws-faq-page">
        {groups.length ? (
          groups.map((group) => (
            <section key={group.id} className="ws-section ws-faq-topic" id={group.id} aria-labelledby={`${group.id}-title`}>
              <header className="ws-faq-topic-head">
                <h2 id={`${group.id}-title`}>{group.topic}</h2>
                <span>
                  {group.faqs.length} {group.faqs.length === 1 ? "question" : "questions"}
                </span>
              </header>
              <FaqList faqs={group.faqs} />
            </section>
          ))
        ) : (
          <Empty collection="faqs">Questions and answers are coming soon.</Empty>
        )}
        <Cta title="Still have a question?" text="Write to us and we'll reply by email." />
      </div>
    </SiteFrame>
  );
}

// ---------- Privacy and Terms ----------

export function LegalPage({ site, which }: { site: PublicSite; which: LegalKey }) {
  const stored = site.legal[which];
  // A saved page that is switched on wins. Otherwise the written starting policy is shown.
  const page = stored.published ? stored : defaultLegal()[which];
  const other: LegalKey = which === "privacy" ? "terms" : "privacy";
  const otherTitle = site.legal[other].published
    ? text(site.legal[other].title)
    : text(defaultLegal()[other].title);
  return (
    <SiteFrame page={which}>
      <article className="ws-article ws-legal">
        <header className="ws-article-head">
          <p className="lp-kicker">Legal</p>
          <h1 id="ws-title">{text(page.title)}</h1>
          {text(page.effective) ? <p className="ws-muted">Effective from {formatDay(text(page.effective))}</p> : null}
        </header>
        <RichText source={page.body} className="ws-article-body" />
        <p className="ws-muted ws-legal-other">
          See also our <a href={`/${other}`}>{otherTitle || (other === "privacy" ? "Privacy Policy" : "Terms of Service")}</a>.
        </p>
      </article>
    </SiteFrame>
  );
}

/** `tabTitle` names the page in the browser tab and in search when its heading is a sentence. */
export function pageMeta(site: PublicSite, key: PageKey, fallbackTitle: string, tabTitle?: string) {
  const page = pageWords(site, key);
  const title = `${tabTitle || text(page.title) || fallbackTitle} · Mayfly`;
  // An introduction the page no longer shows shouldn't turn up in search results either.
  const intro = pageFields(key).some((field) => field.key === "intro") ? text(page.intro) : "";
  const description = text(page.description) || intro || undefined;
  return {
    title,
    description,
    // Next replaces these whole, so the site name and picture from the layout are repeated here.
    openGraph: { title, description, siteName: "Mayfly", type: "website" as const, images: [SHARE_IMAGE] },
    twitter: { card: "summary_large_image" as const, title, description, images: [SHARE_IMAGE.url] },
  };
}
