/**
 * The website's content rules without a server: safe links, video links, field checks, simple formatting, saved
 * content read back, and what the public may see.
 * Run with: npx tsx scripts/test-site-content-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const c = await import("../src/lib/site-content");
  const rt = await import("../src/lib/rich-text");
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };

  check("links: web, mail, phone and this site only", () => {
    assert.equal(c.safeHref("/about"), "/about");
    assert.equal(c.safeHref("https://example.com/x"), "https://example.com/x");
    assert.equal(c.safeHref("mailto:a@b.co"), "mailto:a@b.co");
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "//evil.example", "/\\evil", "vbscript:x", "https://x y", "http://localhost"]) {
      assert.equal(c.safeHref(bad), null, bad);
    }
  });

  check("videos: YouTube and Vimeo only", () => {
    assert.deepEqual(c.parseVideo("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), { provider: "youtube", id: "dQw4w9WgXcQ" });
    assert.deepEqual(c.parseVideo("https://youtu.be/dQw4w9WgXcQ?t=3"), { provider: "youtube", id: "dQw4w9WgXcQ" });
    assert.deepEqual(c.parseVideo("https://vimeo.com/123456789"), { provider: "vimeo", id: "123456789" });
    assert.equal(c.parseVideo("https://evil.example/watch?v=dQw4w9WgXcQ"), null);
    assert.equal(c.parseVideo("https://www.youtube.com/watch?v=bad\"id"), null);
  });

  check("fields are checked and cleaned", () => {
    const spec = c.collectionSpec("testimonials")!;
    const ok = c.checkFields(spec.fields, { name: "  Asha\u0000 ", quote: "Good", rating: "4", published: true });
    assert.ok(ok.ok);
    if (ok.ok) assert.deepEqual(ok.value, { name: "Asha", quote: "Good", rating: 4, featured: false, sample: false, published: true });
    const bad = c.checkFields(spec.fields, { name: "A", quote: "x".repeat(801) });
    assert.equal(bad.ok, false);
    const img = c.checkFields(spec.fields, { name: "A", quote: "q", photo: "abc.svg" });
    assert.equal(img.ok, false);
  });

  check("simple formatting never produces HTML or unsafe links", () => {
    const blocks = rt.parseRich("## Title\n\n<script>x</script> [a](javascript:alert(1)) [b](/docs) **bold**\n\n- one\n- two\n\n![pic](media:aaaaaaaaaaaaaaaaaaaaaaaa.png)\n\n![bad](https://evil.example/x.png)");
    assert.equal(blocks[0].t, "h2");
    const para = JSON.stringify(blocks[1]);
    assert.ok(para.includes("<script>x</script>"), "kept as text");
    assert.ok(!para.includes("javascript:"));
    assert.ok(para.includes('"href":"/docs"'));
    assert.equal(blocks[2].t, "ul");
    assert.equal(blocks[3].t, "img");
    assert.equal(blocks.length, 5, "the outside picture is plain text, not an image");
    assert.equal(blocks[4].t, "p");
  });

  check("starting content: real facts only, samples marked, legal pages hidden", () => {
    const site = c.defaultSite();
    assert.equal(site.team.length + site.milestones.length, 0);
    assert.ok(site.testimonials.length > 0 && site.testimonials.every((t) => t.sample === true), "starting testimonials are all marked as samples");
    assert.ok(site.clients.length > 0 && site.clients.every((t) => t.sample === true), "starting clients and partners are all marked as samples");
    assert.equal(site.legal.privacy.published, true);
    const pub = c.publicSite(site);
    assert.equal(pub.legal.privacy.published, true);
    assert.equal(typeof pub.legal.privacy.body, "string");
    assert.equal(pub.clients.length + pub.jobs.length + pub.testimonials.length, 0, "sample clients, jobs and reviews stay off the public site");
    assert.ok(pub.posts.length > 0 && pub.posts.every((t) => t.sample !== true), "sample posts stay off the public site too");
  });

  check("the older free line on the home page gains the price, and an edited one is kept", () => {
    const usps = (list: string[]) => c.asSite({ pages: { home: { usps: list } } }).pages.home.usps;
    assert.deepEqual(usps(["Free for one project, no card", "Ours"]), ["Free for one project, no card, then from ₹1.50 per awake hour", "Ours"]);
    assert.deepEqual(usps(["Free to try"]), ["Free to try"]);
  });

  check("older Services text loses its repeated list, and Setup help gets a button once", () => {
    const oldBody =
      "Mayfly builds each pull request with your Dockerfile, or writes one for common apps, and runs it as a preview. Reviewers, designers and testers open the link and click through the change.\n\n- Previews sleep when nobody visits and wake on the next visit\n- Feedback pins let reviewers comment on the page itself\n- Previews are removed when the pull request is merged or closed";
    const services = c.defaultServices().map((s) => (s.id === "svc-previews" ? { ...s, body: oldBody } : { ...s, ctaLabel: "", ctaHref: "" }));
    const old = c.asSite({ services });
    const previews = old.services.find((s) => s.id === "svc-previews");
    const setup = old.services.find((s) => s.id === "svc-setup");
    assert.ok(previews && !String(previews.body).includes("\n- "), "the repeated bullet list is gone");
    assert.equal(setup?.ctaHref, "/contact?topic=setup", "Setup help gets a Contact button, with its topic chosen");
    const removed = c.asSite({ services, samples: ["setup-cta"] });
    assert.ok(!removed.services.find((s) => s.id === "svc-setup")?.ctaHref, "a button an editor removed stays removed");
  });

  check("older Services cards gain the free allowance and the setup topic, and edited ones are left alone", () => {
    const [previews, setup] = c.defaultServices();
    const oldFeatures = ["A link on each pull request", "Sleeps when idle, wakes on visit", "Removed when the pull request closes"];
    const site = c.asSite({ services: [{ ...previews, features: oldFeatures }, { ...setup, ctaHref: "/contact" }], samples: ["setup-cta"] });
    assert.deepEqual(site.services[0].features, previews.features);
    assert.ok((site.services[0].features as string[]).some((f) => f.includes("30 awake hours")), "says what is free");
    assert.equal(site.services[1].ctaHref, "/contact?topic=setup");
    const edited = c.asSite({ services: [{ ...previews, features: ["Ours"] }, { ...setup, ctaLabel: "Talk to us", ctaHref: "/contact" }], samples: ["setup-cta"] });
    assert.deepEqual(edited.services[0].features, ["Ours"]);
    assert.equal(edited.services[1].ctaHref, "/contact");
    const unpriced = [{ ...setup, priceNote: "" }];
    assert.equal(c.asSite({ services: unpriced }).services[0].priceNote, setup.priceNote, "Setup help gets its price note once");
    assert.ok(!c.asSite({ services: unpriced, samples: ["setup-price"] }).services[0].priceNote, "a price note an editor removed stays removed");
  });

  check("saved placeholder posts become finished articles, and edited or hidden ones are respected", () => {
    const old = { id: "sample-post-3", slug: "sample-mayfly-now-in-india", title: "Sample post: paying in rupees with Razorpay", category: "news", summary: "Sample text", body: "This is a sample post.", author: "Mayfly team (sample)", sample: true, published: true, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
    const saved = (post: Record<string, unknown>) => c.asSite({ posts: [post], samples: ["posts", "posts-images"] });
    const done = c.publicSite(saved(old)).posts;
    assert.equal(done.length, 1, "the article shows on the website");
    assert.equal(done[0].slug, "paying-in-rupees");
    assert.ok(!/sample/i.test([done[0].title, done[0].summary, done[0].body, done[0].author].join(" ")), "without the word sample");
    assert.equal(c.publicSite(saved({ ...old, published: false })).posts.length, 0, "a hidden post stays hidden");
    assert.equal(saved({ ...old, title: "Our own title" }).posts[0].title, "Our own title", "a post an editor retitled is left alone");
    assert.deepEqual(c.asSite(JSON.parse(JSON.stringify(saved(old)))).posts, saved(old).posts, "saving again changes nothing");
  });

  check("sample clients are added once to content saved before they existed", () => {
    const old = c.asSite({ clients: [] });
    assert.ok(old.clients.length > 0 && old.clients.every((t) => t.sample === true), "old content with no clients gets the samples");
    assert.deepEqual(old.samples, ["clients", "posts", "posts-images", "jobs", "faqs-more", "setup-cta", "setup-price", "hiring-steps"]);
    assert.ok(old.posts.length === 6 && old.posts.every((t) => t.sample !== true), "old content with no posts gets the six articles");
    assert.ok(old.posts.some((t) => t.id === "post-asleep"), "and the illustrated articles");
    assert.ok(old.jobs.length > 0 && old.jobs.every((t) => t.sample === true && t.open === false), "and closed sample jobs");
    const cleared = c.asSite({ clients: [], posts: [], jobs: [], samples: ["clients", "posts", "jobs"] });
    assert.equal(cleared.jobs.length, 0, "deleted sample jobs stay deleted");
    assert.deepEqual(cleared.posts.map((post) => post.id).sort(), ["post-asleep", "post-awake-hours", "post-review-the-page"], "illustrated articles stay after sample posts are removed");
    assert.equal(cleared.clients.length, 0, "deleting every sample doesn't bring them back");
    const real = c.asSite({ clients: [{ id: "real-1", name: "Real Co", kind: "client", published: true, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }] });
    assert.deepEqual(real.clients.map((x) => x.name), ["Real Co"], "real clients are never mixed with samples");
  });

  check("saved content is checked again when read", () => {
    const site = c.asSite({
      pages: { about: { title: "", intro: "Hi" } },
      legal: { terms: { title: "T", body: "B", published: true, reviewed: false } },
      posts: [
        { id: "p1", title: "A", summary: "s", body: "b", createdAt: "2026-12-01T00:00:00Z", published: true, slug: "a" },
        { id: "p2", title: "A", summary: "s", body: "b", createdAt: "2026-12-01T00:00:00Z", published: false, slug: "a" },
        { id: "bad id!", title: "B", summary: "s", body: "b", createdAt: "2026-12-01T00:00:00Z" },
        { id: "p3", summary: "no title", body: "b", createdAt: "2026-12-01T00:00:00Z" },
      ],
      media: [{ file: "../x.png", size: 3 }],
    });
    assert.equal(site.pages.about.title, "About Mayfly", "a missing heading falls back");
    assert.equal(site.legal.terms.published, false, "never shown unreviewed");
    assert.deepEqual(site.posts.map((p) => p.id), ["post-awake-hours", "post-review-the-page", "post-asleep", "p1", "p2"]);
    assert.notEqual(site.posts[0].slug, site.posts[1].slug, "addresses stay unique");
    assert.equal(site.media.length, 0);
    const pub = c.publicSite(site);
    assert.deepEqual(pub.posts.map((p) => p.id), ["post-awake-hours", "post-review-the-page", "post-asleep", "p1"], "drafts are not public");
    assert.equal((pub as Record<string, unknown>).applications, undefined);
    assert.equal((pub as Record<string, unknown>).staff, undefined);
  });

  check("a job past its closing date takes no applications", () => {
    const site = c.asSite({ jobs: [{ id: "j1", title: "Dev", summary: "s", body: "b", createdAt: "2026-01-01T00:00:00Z", open: true, published: true, closes: "2026-02-01" }] });
    assert.equal(c.publicSite(site, Date.parse("2026-03-01T00:00:00Z")).jobs[0].open, false);
    assert.equal(c.publicSite(site, Date.parse("2026-01-15T00:00:00Z")).jobs[0].open, true);
  });

  check("roles", () => {
    const writer = { admin: false as const, role: "writer" as const, label: "w", userId: "u" };
    const hiring = { admin: false as const, role: "hiring" as const, label: "h", userId: "u" };
    assert.ok(c.canEditCollection(writer, "posts"));
    assert.ok(!c.canEditCollection(writer, "jobs"));
    assert.ok(c.canEditCollection(hiring, "jobs"));
    assert.ok(!c.canUseMedia(hiring));
    assert.ok(c.canSeeApplications(hiring) && !c.canSeeApplications(writer));
    assert.ok(!c.canEditLegal(writer));
  });

  check("the one-word Careers heading is replaced, an edited one is kept", () => {
    const start = c.defaultSite().pages.careers;
    const old = c.asSite({ pages: { careers: { title: "Careers", intro: "Help teams see their work before it ships." } } });
    assert.equal(old.pages.careers.title, start.title);
    assert.equal(old.pages.careers.intro, start.intro);
    const edited = c.asSite({ pages: { careers: { title: "Careers", intro: "Join us in Pune." } } });
    assert.equal(edited.pages.careers.title, "Careers");
    assert.equal(edited.pages.careers.intro, "Join us in Pune.");
  });

  check("a list straight under a heading or a line of text is a list", () => {
    const kinds = (source: string) => rt.parseRich(source).map((block) => block.t);
    assert.deepEqual(kinds("## What you'll do\n- Build things\n- Fix bugs"), ["h2", "ul"]);
    assert.deepEqual(kinds("### Steps\n1. One\n2. Two"), ["h3", "ol"]);
    assert.deepEqual(kinds("You'll need:\n- React\n- Node.js"), ["p", "ul"]);
    assert.deepEqual(kinds("One line\n- a dash\nand more text"), ["p"]);
  });

  check("hiring steps are added once to an older Careers page, and stay removed", () => {
    const start = c.defaultSite().pages.careers.hiring as string[];
    assert.equal(start.length, 3);
    const careers = { title: "Join us" };
    assert.deepEqual(c.asSite({ pages: { careers } }).pages.careers.hiring, start);
    assert.equal(c.asSite({ pages: { careers }, samples: ["hiring-steps"] }).pages.careers.hiring, undefined);
    assert.deepEqual(c.asSite({ pages: { careers: { ...careers, hiring: ["Call: We talk."] } } }).pages.careers.hiring, ["Call: We talk."]);
  });

  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
