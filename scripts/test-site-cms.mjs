/**
 * The website and its content manager (Admin → Website), end to end: the ten public pages load with the starting
 * content; the admin's changes show on the next page load; drafts stay hidden; typed HTML and javascript: links never
 * reach a page as code; pictures are checked by their bytes (SVG refused) and served safely; Privacy and Terms can't
 * be shown before review; website roles see and change only their part; job applications (with a PDF CV) are rate
 * limited and only the hiring team can read them; changes from another site are refused; everything survives a restart.
 * Run: npm run build && node scripts/test-site-cms.mjs
 * Uses ./data (JSON state) and deletes it afterwards, and port 13082. MONGODB_URI is ignored.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import net from "node:net";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 13082;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = randomBytes(32).toString("hex");
const SESSION_SECRET = randomBytes(24).toString("hex");

let passed = 0;
function check(cond, message, detail) {
  if (!cond) throw new Error(`FAIL: ${message}${detail === undefined ? "" : ` → ${JSON.stringify(detail).slice(0, 600)}`}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

function sessionCookie(userId) {
  const key = createHash("sha256").update(`mayfly-user-session:${SESSION_SECRET}`).digest();
  const payload = `${userId}.${Math.floor(Date.now() / 1000) + 3600}`;
  return `mayfly_user=${payload}.${createHmac("sha256", key).update(payload).digest("hex")}`;
}

const now = "2026-12-01T10:00:00.000Z";
await rm(path.join(root, "data"), { recursive: true, force: true });
await mkdir(path.join(root, "data"), { recursive: true });
await writeFile(
  path.join(root, "data", "state.json"),
  JSON.stringify({
    environments: [],
    users: [
      { id: "u-writer", name: "Wren", email: "wren@mayfly.test", createdAt: now },
      { id: "u-hire", name: "Hari", email: "hari@mayfly.test", createdAt: now },
      { id: "u-client", name: "Cleo", email: "cleo@client.test", createdAt: now },
    ],
  }),
);

/** A tiny mail server that keeps every message, so the job application emails go nowhere else. */
const mails = [];
let refuse = "";
const mailServer = net.createServer((socket) => {
  socket.setEncoding("utf8");
  socket.on("error", () => {});
  socket.write("220 catcher ready\r\n");
  let buffer = "";
  let data = null;
  socket.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\r\n")) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      if (data) {
        if (line === ".") {
          mails.push(data.join("\r\n"));
          data = null;
          socket.write("250 queued\r\n");
        } else data.push(line.startsWith("..") ? line.slice(1) : line);
      } else if (line === "DATA") {
        data = [];
        socket.write("354 go ahead\r\n");
      } else if (refuse && line.startsWith("RCPT") && line.includes(refuse)) socket.write("554 Message rejected: Email address is not verified.\r\n");
      else if (line === "QUIT") socket.end("221 bye\r\n");
      else socket.write("250 ok\r\n");
    }
  });
});
await new Promise((resolve) => mailServer.listen(0, "127.0.0.1", resolve));
mailServer.unref();

let log = "";
let mayfly = null;
async function startMayfly() {
  log = "";
  mayfly = spawn(process.execPath, ["dist/server.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), MONGODB_URI: " ", PREVIEW_RUNTIME: "process", PREVIEW_BASE_URL: BASE, DEMO_PREVIEW: "", PREVIEW_REPOS: "", MAYFLY_ADMIN_TOKEN: ADMIN, MAYFLY_SESSION_SECRET: SESSION_SECRET, GITHUB_TOKEN: "", GITHUB_WEBHOOK_SECRET: "", SMTP_URL: `smtp://127.0.0.1:${mailServer.address().port}`, REPORT_EMAIL_FROM: "Mayfly <mayfly@example.com>", APPLICATION_EMAIL_TO: "hr@example.com" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  mayfly.stdout.on("data", (c) => (log += c));
  mayfly.stderr.on("data", (c) => (log += c));
  for (let i = 0; i < 150; i += 1) {
    if (/Mayfly ready/.test(log)) return;
    if (mayfly.exitCode != null) throw new Error(`Mayfly exited:\n${log}`);
    await sleep(100);
  }
  throw new Error(`Mayfly did not start:\n${log}`);
}
async function stopMayfly() {
  if (!mayfly || mayfly.exitCode != null) return;
  const exited = new Promise((resolve) => mayfly.once("exit", resolve));
  mayfly.kill("SIGTERM");
  await exited;
}

const admin = { authorization: `Bearer ${ADMIN}`, origin: BASE };
const as = (id) => ({ cookie: sessionCookie(id), origin: BASE });
async function api(method, url, body, headers = {}) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
const page = async (url) => {
  const res = await fetch(`${BASE}${url}`);
  return { status: res.status, html: await res.text() };
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");

try {
  await startMayfly();

  // ---------- The pages ----------
  for (const [url, text] of [
    ["/about", "About Mayfly"],
    ["/services", "Pull request previews"],
    ["/blog", "What an awake hour costs"],
    ["/careers", "No openings right now"],
    ["/clients", "Mayfly is in early access"],
    ["/testimonials", "no customer reviews yet"],
    ["/faq", "Which pull requests get a preview?"],
    ["/privacy", "Privacy Policy"],
    ["/terms", "Terms of Service"],
    ["/contact", "Contact us"],
  ]) {
    const p = await page(url);
    check(p.status === 200 && p.html.includes(text), `${url} loads with its starting content`, { status: p.status });
  }
  const home = await page("/");
  for (const href of ["/about", "/services", "/blog", "/faq", "/privacy", "/terms", "/contact"]) {
    check(home.html.includes(`href="${href}"`), `the home page links to ${href}`);
  }
  // These pages always show in the menus, even before there is a real job, client or review.
  for (const href of ["/careers", "/clients", "/testimonials"]) {
    check(home.html.includes(`href="${href}"`), `the home page links to ${href} with no entries yet`);
    check(!/data-site-empty="[^"]*(careers|clients|testimonials)/.test(home.html), `the ${href} link is not hidden`);
  }
  check(home.html.includes("Which pull requests get a preview?"), "the home page FAQ comes from the website content");
  const testimonials = await page("/testimonials");
  check(!/out of 5 from/.test(testimonials.html), "no average rating without real reviews");
  {
    // Nothing invented on the home page: no example companies or reviews until there are real ones.
    check(!/ws-logo-card|lp-quote-card|lp-example/.test(home.html), "the home page shows no clients or reviews while there are no real ones");
    check(!["Cedar Labs", "Harbor Retail", "Northwind Apps", "Northline Studio", "Asha Raman"].some((name) => home.html.includes(name)), "no made-up company or reviewer is named on the home page");
    check(home.html.includes("/screens/board-client-light.webp") && home.html.includes("/screens/board-client-phone-light.webp") && !/<video|mayfly-intro\.mp4/.test(home.html), "the home page opens on the product picture, with no video until someone asks for it");
    check(!home.html.includes("Most popular"), "no plan is called the most popular");
    const menus = [...home.html.matchAll(/<div class="lp-res-menu">[\s\S]*?<\/div>/g)].map((m) => m[0]);
    const menuLinks = (menu = "") => JSON.stringify([...menu.matchAll(/href="([^"]+)"/g)].map((m) => m[1]));
    check(menuLinks(menus[0]) === JSON.stringify(["/#how", "/services", "/app", "/faq"]), "the header's Product menu links to how it works, features, the app and FAQs", menus[0]?.slice(0, 300));
    check(menuLinks(menus[1]) === JSON.stringify(["/about", "/blog", "/contact", "/careers"]), "the header's Company menu links to About us, the blog, Contact us and careers", menus[1]?.slice(0, 300));
    check((home.html.match(/<div class="lp-footer-group">/g) ?? []).length === 4, "the footer has four groups of links");
    const estimate = home.html.match(/id="estimate"[\s\S]*?<ul class="pr-grid"/)?.[0] ?? "";
    check(estimate.includes('type="range"') && estimate.includes('href="/pricing#calculator"') && !estimate.includes("11,520"), "the estimate can be adjusted, links to the calculator and has no always-on price");
    check((await page("/media/mayfly-intro.en.vtt")).html.startsWith("WEBVTT"), "the video's captions load");
  }
  const footerLabel = (html, href) => html.match(new RegExp(`<div class="lp-footer-group">(?:(?!</div>)[\\s\\S])*?<a href="${href}">([^<]*)</a>`))?.[1];
  check(footerLabel(home.html, "/clients") === "Who it&#x27;s for" && footerLabel(home.html, "/testimonials") === "Use cases", "with no real entries, the footer links are named after the use cases", [footerLabel(home.html, "/clients"), footerLabel(home.html, "/testimonials")]);
  // Until there is a real client or review, both pages show use cases: nobody invented, nobody quoted.
  for (const [url, count, title] of [["/clients", 4, "Who Mayfly is for"], ["/testimonials", 6, "What you can do with Mayfly"]]) {
    const { html } = await page(url);
    check((html.match(/class="ws-card ws-use"/g) ?? []).length === count, `${url} shows ${count} use cases`);
    check(html.includes(`<h1 id="ws-title">${title}</h1>`) && html.includes(`<title>${title}`), `${url} doesn't claim clients or reviews in its heading or tab title`);
    check(!/<blockquote|ws-logo-card|Cedar Labs|Harbor Retail|Northwind Apps|Northline Studio|Asha Raman|\bExample\b/.test(html), `${url} names and quotes nobody made up`);
    for (const [, href] of (html.match(/<ul class="ws-grid ws-uses">[\s\S]*?<\/ul>/)?.[0] ?? "").matchAll(/href="(\/[^"#]*)/g)) {
      check((await page(href)).status === 200, `${url} links to ${href}, which loads`);
    }
  }
  {
    const at = (text) => home.html.indexOf(text);
    check(at('id="how"') > 0 && at('id="how"') < at('id="lp-proof-title"'), "How it works comes straight after the top of the home page");
    check(home.html.includes("your team gets a link to try the change"), "the top of the home page says in plain words what Mayfly does");
    check(home.html.includes("then from ₹1.50 per awake hour"), "the top of the home page says what it costs after the free project");
    check(home.html.includes("What Mayfly can do in your repositories") && home.html.includes('href="/docs/github-access"'), "the home page lists the GitHub access and links to how to disconnect");
    check(home.html.includes("After you press Start free"), "the home page shows the steps after Start free");
    check(home.html.includes("Get the app") && !home.html.includes("Download APK"), "the app button is named after the page it opens");
    check(/Sign up for(<!-- -->| )+Pay as you go/.test(home.html), "the paid plan's button says it opens sign-up");
    check(!home.html.includes('id="lp-services-title"') && home.html.includes("Setup help for teams"), "the services sit inside What Mayfly does, not in a second intro section");
    const stacks = home.html.match(/id="stacks"[\s\S]*?<\/ul>/)?.[0] ?? "";
    check(["Next.js", "Django", "Go", "Spring Boot"].every((name) => stacks.includes(`<li>${name}</li>`)) && home.html.includes('href="/docs/supported-apps"'), "the home page lists the supported stacks and links to the details");
    const access = await page("/docs/github-access");
    check(access.status === 200 && access.html.includes("Disconnect a repository"), "the docs say how to disconnect a repository");
  }
  check(home.html.includes("30 awake hours a month"), "the Sandbox card on the home page states its monthly limit");
  const visible = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ");
  for (const url of ["/", "/about", "/services", "/pricing", "/blog", "/careers", "/clients", "/testimonials", "/faq", "/contact", "/app"]) {
    check(!/\bsamples?\b/i.test(visible((await page(url)).html)), `${url} never says "sample"`);
  }
  const blog = await page("/blog");
  for (const title of ["How a preview falls asleep and wakes up", "Reviewing design changes on a real page", "Paying in rupees with Razorpay"]) {
    check(blog.html.includes(title), `the blog lists "${title}"`);
  }
  const moved = await page("/blog/sample-mayfly-now-in-india");
  check(moved.status === 200 && moved.html.includes("Every payment on Billing has a receipt") && !/\bsample\b/i.test(visible(moved.html)), "an old blog address leads to the finished article");
  const aboutPictures = (await page("/about")).html.match(/\/media\/about\/[a-z-]+\.webp/g) ?? [];
  check(new Set(aboutPictures).size === 3, "the About page shows its three picture cards beside the title", aboutPictures);
  for (const file of new Set(aboutPictures)) {
    const res = await fetch(`${BASE}${file}`);
    check(res.status === 200 && res.headers.get("content-type") === "image/webp", `the About page picture ${file} loads`);
  }
  check((await page("/blog/nothing-here")).status === 404, "an unknown blog post is a 404");

  // ---------- Who may edit ----------
  check((await api("GET", "/api/site/admin")).status === 401, "the editor needs a sign-in");
  check((await api("GET", "/api/site/admin", undefined, as("u-client"))).status === 403, "a client account without a website role is refused");
  const adminView = await api("GET", "/api/site/admin", undefined, admin);
  check(adminView.status === 200 && adminView.json.editor.admin === true && Array.isArray(adminView.json.staff), "the admin sees everything, including who can edit");

  // ---------- Page text ----------
  const about = { ...adminView.json.site.pages.about, title: "About the Mayfly team", intro: "<script>alert(1)</script> We build previews.", mission: "Ship with confidence." };
  let r = await api("PUT", "/api/site/admin/pages/about", about, admin);
  check(r.status === 200, "the admin changes About us", r.json);
  let p = await page("/about");
  check(p.html.includes("About the Mayfly team") && p.html.includes("Ship with confidence."), "the change shows on the next page load");
  check(!p.html.includes("<script>alert(1)</script>") && p.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "typed HTML is shown as text, never run");
  r = await api("PUT", "/api/site/admin/pages/about", { ...about, title: "" }, admin);
  check(r.status === 400 && r.json.field === "title", "a page needs its heading", r.json);
  r = await api("PUT", "/api/site/admin/pages/about", { ...about, video: "https://evil.example/video" }, admin);
  check(r.status === 400 && r.json.field === "video", "only YouTube and Vimeo videos can be embedded", r.json);
  r = await api("PUT", "/api/site/admin/pages/about", { ...about, video: "https://youtu.be/dQw4w9WgXcQ" }, admin);
  check(r.status === 200, "a YouTube video is accepted");
  check((await page("/about")).html.includes("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"), "and embedded without tracking cookies");
  r = await api("PUT", "/api/site/admin/pages/home", { title: "Previews your whole team can open", intro: "Fresh intro.", announcement: "We're hiring", announcementHref: "javascript:alert(1)" }, admin);
  check(r.status === 400 && r.json.field === "announcementHref", "a javascript: link is refused", r.json);
  r = await api("PUT", "/api/site/admin/pages/home", { title: "Previews your whole team can open", intro: "Fresh intro.", announcement: "We're hiring", announcementHref: "/careers" }, admin);
  check(r.status === 200, "the admin changes the home page");
  const home2 = await page("/");
  check(home2.html.includes("Previews your whole team can open") && home2.html.includes("We&#x27;re hiring"), "the home page shows the new heading and announcement");

  // ---------- Lists ----------
  r = await api("POST", "/api/site/admin/items/posts", { title: "Hello world", summary: "Our first post.", body: "## Intro\n\nRead [this](javascript:alert(1)) and [docs](/docs).\n\n<img src=x onerror=alert(1)>", category: "news", published: false }, admin);
  check(r.status === 200 && r.json.id, "a draft post is added", r.json);
  const postId = r.json.id;
  const slug = r.json.site.posts.find((x) => x.id === postId).slug;
  check(slug === "hello-world", "it gets a web address from its title", slug);
  check((await page(`/blog/${slug}`)).status === 404 && !(await page("/blog")).html.includes("Hello world"), "a draft isn't on the website");
  const post = r.json.site.posts.find((x) => x.id === postId);
  r = await api("PUT", `/api/site/admin/items/posts/${postId}`, { ...post, title: "Hello, world", published: true }, admin);
  check(r.status === 200 && r.json.site.posts[0].slug === "hello-world", "publishing keeps the address when the title changes", r.json.site?.posts?.[0]);
  p = await page(`/blog/${slug}`);
  check(p.status === 200 && p.html.includes("Hello, world") && p.html.includes('href="/docs"'), "the published post shows, with its safe links");
  check(!p.html.includes("javascript:") && !/<img[^>]+onerror/i.test(p.html), "the javascript: link and the typed <img> never reach the page as code");
  r = await api("POST", "/api/site/admin/items/testimonials", { name: "Asha", quote: "Great.", rating: 9, published: true }, admin);
  check(r.status === 400 && r.json.field === "rating", "ratings are 1 to 5", r.json);
  r = await api("POST", "/api/site/admin/items/faqs", { question: "Is it fast?", answer: "Yes.", published: true, home: true }, admin);
  check(r.status === 200, "a FAQ is added");
  check((await page("/faq")).html.includes("Is it fast?") && (await page("/")).html.includes("Is it fast?"), "it shows on the FAQ page and, marked for it, the home page");
  const faqs = r.json.site.faqs;
  r = await api("POST", "/api/site/admin/items/faqs/order", { ids: [faqs.at(-1).id, ...faqs.slice(0, -1).map((f) => f.id)] }, admin);
  check(r.status === 200 && r.json.site.faqs[0].question === "Is it fast?", "FAQs can be reordered");
  r = await api("DELETE", `/api/site/admin/items/faqs/${faqs.at(-1).id}`, undefined, admin);
  check(r.status === 200 && !r.json.site.faqs.some((f) => f.question === "Is it fast?"), "and deleted");

  // ---------- Pictures ----------
  const upload = async (bytes, type, headers = admin) => {
    const res = await fetch(`${BASE}/api/site/admin/media`, { method: "POST", headers: { ...headers, "content-type": type, "x-file-name": "logo.png" }, body: bytes });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  r = await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "image/png");
  check(r.status === 400, "an SVG pretending to be a PNG is refused", r.json);
  r = await upload(Buffer.from("<svg/>"), "image/svg+xml");
  check(r.status === 415, "SVG pictures are refused");
  r = await upload(Buffer.alloc(3 * 1024 * 1024 + 10, 1), "image/png");
  check(r.status === 413, "a picture over 3 MB is refused", r.json);
  r = await upload(PNG, "image/png", { authorization: `Bearer ${ADMIN}` });
  check(r.status === 200 && /^[a-f0-9]{24}\.png$/.test(r.json.file), "a PNG is uploaded under a random name", r.json);
  const file = r.json.file;
  const img = await fetch(`${BASE}/site-media/${file}`);
  check(img.status === 200 && img.headers.get("content-type") === "image/png" && img.headers.get("x-content-type-options") === "nosniff" && /sandbox/.test(img.headers.get("content-security-policy") ?? ""), "it is served as a PNG, sandboxed, never sniffed", Object.fromEntries(img.headers));
  check((await fetch(`${BASE}/site-media/../state.json`)).status === 404 && (await fetch(`${BASE}/site-media/${"0".repeat(24)}.png`)).status === 404, "other files can't be read through it");
  r = await api("POST", "/api/site/admin/items/clients", { name: "Acme", kind: "client", logo: file, url: "https://acme.example", published: true }, admin);
  check(r.status === 200, "a client is added with its logo");
  check((await page("/clients")).html.includes(`/site-media/${file}`), "the logo shows on the Clients page");
  const withClient = (await page("/")).html;
  check(footerLabel(withClient, "/clients") === "Clients and partners" && footerLabel(withClient, "/testimonials") === "Use cases", "the first real client brings back that footer link's own name");
  check((await page("/clients")).html.includes("The teams and organisations we work with."), "a real client brings back the page's own introduction");
  check(/ws-logo-card">[\s\S]*?<h3>Acme<\/h3>/.test((await page("/")).html), "the first real client brings the clients section back to the home page");
  r = await api("DELETE", `/api/site/admin/media/${file}`, undefined, admin);
  check(r.status === 409 && /Clients/.test(r.json.error), "a picture in use can't be deleted", r.json);
  r = await api("POST", "/api/site/admin/items/clients", { name: "Bad", logo: "../../etc/passwd", published: true }, admin);
  check(r.status === 400 && r.json.field === "logo", "only library pictures can be used", r.json);

  // ---------- Legal pages ----------
  const legal = adminView.json.site.legal.privacy;
  r = await api("PUT", "/api/site/admin/legal/privacy", { ...legal, reviewed: false, published: true }, admin);
  check(r.status === 400 && r.json.field === "reviewed", "the Privacy Policy can't be shown before a lawyer's review is ticked", r.json);
  r = await api("PUT", "/api/site/admin/legal/privacy", { ...legal, body: "Run by [company name].", reviewed: true, published: true }, admin);
  check(r.status === 400 && r.json.field === "body", "nor while [square brackets] are left in it", r.json);
  r = await api("PUT", "/api/site/admin/legal/privacy", { title: "Privacy Policy", body: "## Who we are\n\nAcme Pvt Ltd. See [Terms](/terms).", reviewed: true, published: true, effective: "2026-12-20" }, admin);
  check(r.status === 200, "a reviewed, completed policy is shown", r.json);
  p = await page("/privacy");
  check(p.html.includes("Acme Pvt Ltd") && p.html.includes("Effective from"), "the Privacy page shows it");

  // ---------- Website roles ----------
  r = await api("PUT", "/api/site/admin/staff", { email: "nobody@mayfly.test", role: "writer" }, admin);
  check(r.status === 400 && r.json.field === "email", "a role needs an existing account", r.json);
  r = await api("PUT", "/api/site/admin/staff", { email: "wren@mayfly.test", role: "writer" }, as("u-writer"));
  check(r.status === 403, "only the admin hands out roles");
  check((await api("PUT", "/api/site/admin/staff", { email: "wren@mayfly.test", role: "writer" }, admin)).status === 200, "the admin makes Wren a blog writer");
  check((await api("PUT", "/api/site/admin/staff", { email: "hari@mayfly.test", role: "hiring" }, admin)).status === 200, "and Hari a hiring manager");
  check((await api("GET", "/api/site/access", undefined, as("u-writer"))).json.access === "writer", "Wren's menu shows Website");
  const writerView = await api("GET", "/api/site/admin", undefined, as("u-writer"));
  check(writerView.status === 200 && writerView.json.staff === undefined && writerView.json.site.applications.length === 0, "a writer doesn't see who can edit or job applications");
  r = await api("POST", "/api/site/admin/items/posts", { title: "Writer post", summary: "From Wren.", body: "Text.", published: true }, as("u-writer"));
  check(r.status === 200, "the writer adds a post", r.json);
  r = await api("POST", "/api/site/admin/items/services", { name: "Sneaky", summary: "No.", published: true }, as("u-writer"));
  check(r.status === 403, "but can't add a service");
  r = await api("PUT", "/api/site/admin/pages/about", about, as("u-writer"));
  check(r.status === 403, "or change About us");
  r = await api("POST", "/api/site/admin/items/posts", { title: "Cross-site", summary: "x", body: "x" }, { cookie: sessionCookie("u-writer"), origin: "https://evil.example" });
  check(r.status === 403, "a change sent from another site is refused");
  r = await upload(PNG, "image/png", as("u-hire"));
  check(r.status === 403, "a hiring manager can't upload pictures");

  // ---------- Careers ----------
  r = await api("POST", "/api/site/admin/items/jobs", { title: "Frontend engineer", type: "full-time", experience: "2 to 4 years", pay: "Paid monthly", summary: "Build the dashboard.", body: "## You'll\n\n- Build things", open: true, published: true }, as("u-hire"));
  check(r.status === 200, "the hiring manager posts a job", r.json);
  const job = r.json.site.jobs.find((j) => j.title === "Frontend engineer");
  const signUp = `/signin?tab=signup&amp;next=${encodeURIComponent(`/careers/${job.slug}#apply`)}`;
  p = await page(`/careers/${job.slug}`);
  check(p.status === 200 && p.html.includes("Frontend engineer") && p.html.includes(signUp) && !p.html.includes("Send application"), "a visitor is asked to sign up before applying");
  const asClient = async (url) => (await fetch(`${BASE}${url}`, { headers: { cookie: sessionCookie("u-client") } })).text();
  const jobPage = await asClient(`/careers/${job.slug}`);
  check(jobPage.includes("Send application") && jobPage.includes('value="cleo@client.test"') && !jobPage.includes(signUp), "a signed-in person gets the application form, with their email filled in");
  check((await page("/careers")).html.includes("Frontend engineer"), "and Careers lists it");
  p = await page("/careers");
  check(p.html.includes("2 to 4 years") && p.html.includes("Paid monthly"), "with its experience and pay");
  check(!p.html.includes("ws-hero") && p.html.includes("Open roles"), "Careers starts with its open roles, with no title block");
  r = await api("PUT", "/api/site/admin/pages/careers", { culture: "We pair often.", hiring: "" }, admin);
  check(r.status === 200, "and can be saved without a heading", r.json);
  check(p.html.includes(signUp) && !p.html.includes(`href="/careers/${job.slug}#apply"`), "Apply now leads a visitor to Sign up, then to the form");
  check((await asClient("/careers")).includes(`href="/careers/${job.slug}#apply"`), "and a signed-in person straight to the form");
  r = await api("POST", "/api/site/apply", { jobId: job.id, name: "Ira", email: "ira@example.com", link: "https://ira.example" });
  check(r.status === 401 && r.json.code === "signed_out", "an application without an account is refused", r.json);
  const apply = (body, ip) => api("POST", "/api/site/apply", { jobId: job.id, ...body }, { ...as("u-client"), ...(ip ? { "x-forwarded-for": ip } : {}) });
  r = await apply({ name: "Ira", email: "ira@example.com", resume: { name: "cv.pdf", data: Buffer.from("MZ not a pdf").toString("base64") } });
  check(r.status === 400 && r.json.field === "resume", "a CV that isn't a PDF is refused", r.json);
  r = await apply({ name: "Ira", email: "ira@example.com" });
  check(r.status === 400 && r.json.field === "resume", "an application needs a CV or a profile link", r.json);
  r = await apply({ name: "Ira", email: "ira@example.com", phone: "+91 98765 43210", note: "Hi!", resume: { name: "Ira CV.pdf", data: PDF.toString("base64") } });
  check(r.status === 200, "an application with a PDF CV is accepted", r.json);
  for (let i = 0; i < 50 && mails.length < 2; i += 1) await sleep(100);
  const toHr = mails.find((m) => /^To: hr@example\.com$/m.test(m)) ?? "";
  check(mails.length === 2 && /^Reply-To: ira@example\.com$/m.test(toHr) && /^Subject: Job application: Ira for Frontend engineer$/m.test(toHr), "and emailed to the hiring address, with replies going to the applicant", mails.map((m) => m.slice(0, 300)));
  check(/filename="Ira CV\.pdf"/.test(toHr) && toHr.replace(/\r\n/g, "").includes(PDF.toString("base64")), "with the resume attached");
  const toApplicant = mails.find((m) => /^To: ira@example\.com$/m.test(m)) ?? "";
  check(/^Subject: We've received your application: Frontend engineer$/m.test(toApplicant) && /^Reply-To: hr@example\.com$/m.test(toApplicant) && !toApplicant.includes("filename="), "and the applicant gets a confirmation, with replies going to the hiring address", toApplicant.slice(0, 500));
  r = await apply({ name: "Bot", email: "bot@example.com", link: "https://bot.example", website: "spam" });
  check(r.status === 200, "the bot trap answers as if it worked");
  check(!mails.some((mail) => mail.includes("bot@example.com")), "and sends no email");
  r = await apply({ name: "Ira 2", email: "ira2@example.com", link: "https://ira.example" });
  check(r.status === 200, "a second application from the same address is fine");
  r = await apply({ name: "Ira 3", email: "ira3@example.com", link: "https://ira.example" });
  r = await apply({ name: "Ira 4", email: "ira4@example.com", link: "https://ira.example" });
  check(r.status === 429, "applications are rate limited per address", r.json);
  r = await api("POST", "/api/site/apply", { jobId: "nope", name: "X", email: "x@example.com", link: "https://x.example" });
  check(r.status === 409, "applying to a job that doesn't exist is refused");
  {
    // A sample opening never takes applications, even after "Taking applications" is ticked on it.
    const view = await api("GET", "/api/site/admin", undefined, admin);
    const sampleJob = view.json.site.jobs.find((j) => j.id === "sample-job-1");
    check(sampleJob && sampleJob.sample === true && sampleJob.open === false, "the starting jobs are closed samples", sampleJob);
    check((await api("PUT", "/api/site/admin/items/jobs/sample-job-1", { ...sampleJob, open: true }, admin)).status === 200, "the admin can tick Taking applications on a sample");
    r = await api("POST", "/api/site/apply", { jobId: "sample-job-1", name: "X", email: "x@example.com", link: "https://x.example" });
    check(r.status === 409, "applying to a sample opening is still refused", r.json);
    check(!(await page("/careers/sample-full-stack-engineer")).html.includes("<form"), "a sample opening shows no application form");
  }
  const hireView = await api("GET", "/api/site/admin", undefined, as("u-hire"));
  const apps = hireView.json.site.applications;
  check(apps.length === 3 && !apps.some((a) => a.name === "Bot") && apps.some((a) => a.resume), "the hiring manager sees the applications, without the bot's", apps.map((a) => a.name));
  const withCv = apps.find((a) => a.resume);
  check(withCv.confirmation?.at && !withCv.confirmation.error, "and that the confirmation email was taken by the mail service", withCv.confirmation);
  refuse = "ira@example.com";
  r = await api("POST", `/api/site/admin/applications/${withCv.id}/confirmation`, {}, as("u-hire"));
  check(r.status === 200 && /554 Message rejected/.test(r.json.site.applications.find((a) => a.id === withCv.id).confirmation.error), "a refused confirmation shows the mail service's reason", r.json);
  refuse = "";
  const before = mails.length;
  r = await api("POST", `/api/site/admin/applications/${withCv.id}/confirmation`, {}, as("u-hire"));
  check(r.status === 200 && !r.json.site.applications.find((a) => a.id === withCv.id).confirmation.error && mails.length === before + 1, "and it can be sent again");
  check((await api("POST", `/api/site/admin/applications/${withCv.id}/confirmation`, {}, as("u-writer"))).status === 403, "but not by a writer");
  const cv = await fetch(`${BASE}/api/site/admin/applications/${withCv.id}/cv`, { headers: { cookie: sessionCookie("u-hire") } });
  check(cv.status === 200 && /attachment/.test(cv.headers.get("content-disposition") ?? "") && (await cv.arrayBuffer()).byteLength === PDF.length, "and downloads the CV as an attachment");
  check((await fetch(`${BASE}/api/site/admin/applications/${withCv.id}/cv`, { headers: { cookie: sessionCookie("u-writer") } })).status === 403, "a writer can't download CVs");
  check((await fetch(`${BASE}/api/site/admin/applications/${withCv.id}/cv`)).status === 401, "nor can a visitor");
  r = await api("PATCH", `/api/site/admin/applications/${withCv.id}`, { status: "shortlisted" }, as("u-hire"));
  check(r.status === 200 && r.json.site.applications.find((a) => a.id === withCv.id).status === "shortlisted", "the application is shortlisted");
  r = await api("DELETE", `/api/site/admin/applications/${withCv.id}`, undefined, as("u-hire"));
  check(r.status === 200 && r.json.site.applications.length === 2, "and deleted");
  const resumes = await readdir(path.join(root, "data", "site-private", "resumes")).catch(() => []);
  check(resumes.length === 0, "deleting it removes the CV file too", resumes);
  const jobItem = hireView.json.site.jobs.find((j) => j.id === job.id);
  r = await api("PUT", `/api/site/admin/items/jobs/${job.id}`, { ...jobItem, open: false }, as("u-hire"));
  check(r.status === 200 && (await apply({ name: "Late", email: "late@example.com", link: "https://late.example" }, "10.9.9.9")).status === 409, "a closed job takes no applications");

  // ---------- Access removed, log, restart ----------
  const writerStaff = (await api("GET", "/api/site/admin", undefined, admin)).json.staff.find((s) => s.email === "wren@mayfly.test");
  check((await api("DELETE", `/api/site/admin/staff/${writerStaff.userId}`, undefined, admin)).status === 200, "the admin takes Wren's access away");
  check((await api("GET", "/api/site/admin", undefined, as("u-writer"))).status === 403, "and Wren can't edit any more");
  const logView = await api("GET", "/api/site/admin", undefined, admin);
  check(logView.json.site.log.some((e) => e.who === "wren@mayfly.test" && /Writer post/.test(e.what)), "the change log says who did what");

  await stopMayfly();
  await startMayfly();
  check((await page("/about")).html.includes("About the Mayfly team") && (await page("/blog")).html.includes("Writer post"), "the website keeps its content after a restart");

  console.log(`\n${passed} checks passed`);
} catch (error) {
  console.error(error);
  console.error(log.slice(-3000));
  process.exitCode = 1;
} finally {
  await stopMayfly();
  await rm(path.join(root, "data"), { recursive: true, force: true });
}
