/**
 * The Docs section's pages (/docs and /docs/<slug>). Written from what Mayfly actually does; keep it in step when
 * a feature changes. Inline text supports **bold**, `code` and [links](/path).
 */

export type DocBlock =
  | { h2: string }
  | { h3: string }
  | { p: string }
  | { ul: string[] }
  | { ol: string[] }
  | { code: string }
  | { note: string }
  | { table: { head: string[]; rows: string[][] } }
  | { image: { src: string; alt: string; width: number; height: number } }
  /** A narrated video with its captions drawn into the picture, so the words are also given as text. */
  | { video: { src: string; poster: string; title: string; transcript: string[] } }
  | { cards: { title: string; text: string; href: string }[] };

export type DocPage = {
  slug: string;
  section: string;
  title: string;
  /** One line under the title, also used for search and the page description. */
  summary: string;
  blocks: DocBlock[];
};

export const DOC_SECTIONS = ["Get started", "Previews", "Your apps", "Teams and billing", "Your account", "Administration", "Self-hosting"] as const;

export const DOC_PAGES: DocPage[] = [
  // ── Get started ────────────────────────────────────────────────────────────
  {
    slug: "",
    section: "Get started",
    title: "Mayfly documentation",
    summary: "A live preview for every pull request, that sleeps when nobody is looking.",
    blocks: [
      {
        p: "Mayfly gives every pull request its own running copy of your app. Reviewers, designers and clients open a link instead of pulling the branch. When nobody has used a preview for a while it goes to sleep, wakes on the next visit in seconds, and is removed when the pull request closes or merges.",
      },
      { p: "You pay for **awake time only**. A preview that is asleep costs nothing." },
      { h2: "Watch the demo" },
      { p: "Follow one change from sign-up to merge in a little over two minutes. The video uses sample data, and waits for approval, builds and sleep are shortened." },
      {
        video: {
          src: "/media/mayfly-user-demo.mp4",
          poster: "/media/mayfly-user-demo-poster.jpg",
          title: "Mayfly demo: from sign-up to merge, a narrated video with captions",
          transcript: [
            "This is Mayfly, from your side of the screen. Let's follow one change, from sign-up to merge. Mayfly gives every pull request its own live preview, so your team can try a change before it goes live. Click Start free to begin. Create your account with GitHub, Google, or your email. It's free for one project, and you don't need a card.",
            "A Getting started checklist walks you through setup. First, add a repository. Enter your GitHub repository and press Ask to connect. The Mayfly team reviews and approves each one. Once it's connected, you can add variables, a test database, or your own domain.",
            "Now work the way you always do. Push a branch, and open a pull request on GitHub. Mayfly picks it up and builds that exact commit. No Dockerfile? Mayfly writes one for common web apps. You can follow the build log live. Within a few minutes, Mayfly comments on your pull request. Click Open preview to see your change running.",
            "Here's the new checkout, live in Mayfly's viewer. Previews are private to you and your team. Spotted something? Press Comment. Copy the share link for reviewers outside your team. They don't need a GitHub account. Click the spot that needs changing, write a note, and post it. The feedback lands right on the pull request. Push a fix, and Mayfly rebuilds the preview. The link stays the same.",
            "All your previews live on one board. When nobody is looking, a preview goes to sleep. Time asleep costs nothing. Need it again? Just open the same link. Mayfly wakes it up, usually in a few seconds. Happy with the change? Merge the pull request. Mayfly removes the preview for you. There's nothing to clean up.",
            "Start free with 30 awake hours a month. Need more? Pay as you go starts at ₹1.50 per awake hour. Try Mayfly today.",
          ],
        },
      },
      { h2: "How it fits together" },
      {
        ol: [
          "A pull request is opened on a repository connected to Mayfly.",
          "Mayfly builds that exact commit and starts it. The pull request gets a comment with the preview link.",
          "Every new commit rebuilds the preview in place, so the link stays the same.",
          "Idle previews sleep. The next visit shows a short **Waking up** page and then the app.",
          "When the pull request closes or merges, the preview and its image are deleted.",
        ],
      },
      { h2: "Complete flow chart" },
      {
        p: "How Mayfly works from start to finish: connecting a repository, building a preview, visiting and waking it, clean-up, and Pay as you go credit. Zoom in to read the smaller labels.",
      },
      {
        image: {
          src: "/screens/mayfly-flow-chart.png",
          alt: "Flow chart of how Mayfly works, in five stages: connect a repository, turn a pull request into a live preview, visit, sleep and wake, clean up and remove, and pay with Pay as you go credit.",
          width: 3163,
          height: 4096,
        },
      },
      { h2: "Next steps" },
      {
        cards: [
          { title: "Quickstart", text: "Create an account and get your first preview.", href: "/docs/quickstart" },
          { title: "How previews work", text: "Building, sleeping, waking and clean-up.", href: "/docs/how-previews-work" },
          { title: "Apps Mayfly can build", text: "Dockerfiles, Node, Python, Go, Java and more.", href: "/docs/supported-apps" },
          { title: "Plans and billing", text: "Awake hours, prepaid credit and invoices.", href: "/docs/plans-and-billing" },
        ],
      },
    ],
  },
  {
    slug: "quickstart",
    section: "Get started",
    title: "Quickstart",
    summary: "Create an account, connect a repository and open your first preview.",
    blocks: [
      { p: "Prefer to watch first? [See the two-minute demo](/docs#watch-the-demo)." },
      { h2: "1. Create your account" },
      {
        p: "Open [Sign up](/signin?tab=signup) and create an account with your email and a password, or continue with GitHub or Google. Your account holds your previews, your plan, your credit and your team.",
      },
      {
        note: "Once you're signed in, the **Getting started** checklist at the top of [Previews](/board) walks you through these steps and ticks each one off by itself: connect a repository, open your first preview, choose a plan or add credit, and (optional) chat alerts and inviting your team. Press **Hide** to put it away; [open the checklist](/board?welcome=1) to bring it back.",
      },
      { h2: "2. Choose a plan" },
      {
        p: "Start on **Sandbox** (free, one repository, 30 awake hours a month) or **Pay as you go** (pay per awake hour from prepaid credit). See [Plans and billing](/docs/plans-and-billing).",
      },
      { h2: "3. Connect your repository" },
      {
        p: "On [Repositories](/repositories), enter the repository under **Add a repository** and press **Ask to connect**. The Mayfly team approves each one, and sets the folder the app is in and the preview size with you. A private repository also needs the Mayfly GitHub app installed on it; we'll tell you if that's needed. You add its variables, secrets and test database yourself on the same page. See [GitHub access](/docs/github-access) for what Mayfly can read and change.",
      },
      { h2: "4. Open a pull request" },
      {
        p: "Open a pull request on that repository. Within a few minutes it gets a comment with **Open preview** (Mayfly's viewer) and **Full screen** links. The preview also appears on your [Previews](/board) page.",
      },
      { note: "Pull requests from forks are refused, so code from outside your repository never runs on Mayfly." },
      { h2: "5. Share it" },
      {
        p: "Previews are private: you and your team open them while signed in. For anyone else, send the preview's **share link** (the **Feedback** link in the pull request comment, or **Copy share link** on the preview's review page). They can open the preview and leave comments pinned to a spot on the page (see [Feedback on a preview](/docs/feedback)). To give colleagues all your previews, invite them to your team (see [Teams](/docs/teams)).",
      },
    ],
  },
  {
    slug: "github-access",
    section: "Get started",
    title: "GitHub access",
    summary: "What Mayfly reads and adds in your repositories, and how to disconnect one.",
    blocks: [
      { h2: "Signing in with GitHub" },
      { p: "Signing in shares your GitHub profile and email address. It doesn't give Mayfly your code. You can also sign in with Google, or an email and password." },
      { h2: "In a connected repository" },
      { table: { head: ["What", "Access", "Why"], rows: [
        ["Code", "Read", "To clone the pull request's commit and build it."],
        ["Pull requests", "Read, and add comments", "To know when to build, and to post the preview link, reviewers' feedback and a note before a preview expires."],
        ["Commit statuses", "Read, and add", "To show the **Mayfly — Preview** check on the pull request."],
        ["Repository details", "Read", "GitHub gives this to every app."],
      ] } },
      { p: "Mayfly doesn't push or change code, merge or close pull requests, or change repository settings. When you install the GitHub app, GitHub lists its permissions before you agree, and you pick the repositories." },
      { h2: "Disconnect a repository" },
      { p: "Close the repository's open pull requests first if you want their previews removed straight away. Otherwise a preview stays until its lifetime ends. Delete any variables you saved for it on [Repositories](/repositories) too." },
      {
        ol: [
          "On GitHub, open **Settings → Applications → Installed GitHub Apps**. For an organization, open its **Settings → GitHub Apps**.",
          "Press **Configure** next to the Mayfly app.",
          "Under **Repository access**, remove the repository and save. To disconnect everything, press **Uninstall**.",
        ],
      },
      { p: "If the Mayfly app isn't in that list, the repository was connected without it. [Contact us](/contact) and we'll disconnect it." },
      { p: "To stop signing in with GitHub, open **Settings → Applications → Authorized OAuth Apps** on GitHub and revoke Mayfly." },
    ],
  },
  {
    slug: "concepts",
    section: "Get started",
    title: "Core concepts",
    summary: "The words Mayfly uses: preview, awake time, size, lifetime and account.",
    blocks: [
      { table: { head: ["Term", "What it means"], rows: [
        ["Preview", "A running copy of one pull request's app, at its own address. One per pull request."],
        ["Awake / asleep", "A preview is awake while it is running. After a quiet spell it sleeps; asleep previews use no CPU and cost nothing."],
        ["Awake hours", "What usage is measured in, counted by the second. A Small hour counts as half, a Large hour as two."],
        ["Size", "How much CPU and memory a preview may use: Small, Standard or Large."],
        ["Lifetime", "How long a preview is kept before it is removed, even if the pull request is still open. A new commit resets the clock."],
        ["Account", "Your company's space in Mayfly: repositories, previews, plan, credit and payments. Teammates join it."],
        ["Credit", "Money paid in advance. On Pay as you go, awake time is taken from it."],
      ] } },
    ],
  },

  // ── Previews ──────────────────────────────────────────────────────────────
  {
    slug: "how-previews-work",
    section: "Previews",
    title: "How previews work",
    summary: "What happens from opening a pull request to merging it.",
    blocks: [
      { h2: "Building" },
      {
        p: "For each pull request Mayfly clones the repository, checks out the exact commit and builds it into a container image (10 minute limit). It then runs that image in a locked-down container: no extra privileges, a read-only filesystem with only `/tmp` writable, and memory and CPU limits from the preview's size.",
      },
      { p: "Your app must listen on the port in `$PORT` (3000) and run as an ordinary (non-root) user." },
      { h2: "New commits" },
      { p: "Each push rebuilds the preview and swaps the running container. The link doesn't change, and the pull request comment is updated in place." },
      { h2: "Sleeping and waking" },
      {
        p: "After a period with no requests the preview's app is stopped. The next visit gets a **Waking up** page straight away; the app starts and the page reloads itself, usually within a second or two (a Java app can take around 15 seconds). Requests that aren't for a web page, such as API calls, simply wait for the app to wake.",
      },
      { h2: "Clean-up" },
      {
        ul: [
          "When the pull request closes or merges, the preview, its container and its image are removed.",
          "When the preview's lifetime runs out it is removed, even if the pull request is still open. A new commit restarts the lifetime.",
          "A preview stuck while building or starting is marked failed and cleaned up.",
        ],
      },
      { h2: "When a build fails" },
      {
        p: "The preview shows the error and a short **What to try** list for the common causes: out of memory, a missing package, a base image that can't be pulled, an app that never listens on port 3000, or a size limit.",
      },
    ],
  },
  {
    slug: "opening-previews",
    section: "Previews",
    title: "Opening and sharing previews",
    summary: "The viewer, full screen links and who can open a preview.",
    blocks: [
      { h2: "Two links" },
      {
        ul: [
          "**Open preview** opens it in Mayfly's viewer, with the pull request's details beside it and desktop, tablet and phone widths.",
          "**Full screen** opens just your app, at `/p/<owner>/<repo>/<number>`.",
        ],
      },
      { p: "Both links are in the pull request comment and on the [Previews](/board) page." },
      { h2: "Who can see your previews" },
      {
        p: "Signed in, you and your team see your account's previews on the Previews page. Other customers never see them, and visitors who aren't signed in see a sign-in prompt instead of the list.",
      },
      {
        p: "The preview itself opens only for you and your team, signed in, and for people you give its **share link** (the **Feedback** link in the pull request comment, or **Copy share link** on the preview's review page). Someone without either sees a sign-in page, and their visit doesn't wake the preview or add to your bill. A share link works for that one preview until the preview is removed. If the Mayfly server has a preview password set, visitors enter it once per browser too.",
      },
      { h2: "Finding a preview" },
      { p: "On the Previews page, search by repository, branch or person (`@name` searches people only), or use **Opened by** to see one person's previews." },
    ],
  },
  {
    slug: "custom-domains",
    section: "Previews",
    title: "Your own domain",
    summary: "Open previews at pr-12.preview.yourcompany.com, with HTTPS.",
    blocks: [
      { p: "Each repository can use one domain of yours. Every pull request's preview then opens at `pr-<number>.<your domain>`, such as `https://pr-12.preview.yourcompany.com`, with its own HTTPS certificate. Your app sees itself at the root of the address, as it will in production." },
      { h2: "Set it up" },
      {
        ol: [
          "On [Repositories](/repositories), press **Domain** next to the repository. Only the team owner and team admins can.",
          "Enter a domain just for previews, such as `preview.yourcompany.com`, and press **Add domain**.",
          "At your DNS provider, add the two records Mayfly shows: a **TXT** record at `_mayfly.<your domain>` that proves the domain is yours, and a **CNAME** for `*.<your domain>` that points at Mayfly.",
          "Press **Check now**. Once the TXT record is found, the domain shows **Verified**.",
        ],
      },
      { p: "DNS changes can take a few minutes to show. The first visit to each preview takes a few seconds more while its certificate is made." },
      { note: "Keep the TXT record while you use the domain. Mayfly looks for it again before making certificates, and stops if it's gone." },
      { h2: "Who can open previews there" },
      {
        p: "Nothing changes: your signed-in team, the Mayfly team, and people with a preview's share link. Links on the Previews page and in pull request comments still start at Mayfly's address. Mayfly checks who's visiting there, then sends them on to your domain. Someone who goes straight to your domain without access is sent to Mayfly first.",
      },
      { p: "Mayfly's own sign-in never reaches your domain, so the app in a pull request can't read it. Your domain gets its own pass for that one preview, for up to 8 hours, then checks with Mayfly again." },
      { h2: "Good to know" },
      {
        ul: [
          "A domain can belong to only one Mayfly account. Nobody else can verify yours, because they can't add your TXT record.",
          "Use a name just for previews (like `preview.yourcompany.com`) rather than your main domain, so a preview can never be mistaken for your live site.",
          "The review page still shows the preview from Mayfly's address, so comments work the same.",
          "**Remove domain** sends previews back to Mayfly's address straight away.",
          "If the domain section says custom domains aren't turned on, the Mayfly team still has to switch them on for the server. You can add and verify your domain before then.",
        ],
      },
    ],
  },
  {
    slug: "feedback",
    section: "Previews",
    title: "Feedback on a preview",
    summary: "Let reviewers pin comments to a spot on the page.",
    blocks: [
      {
        p: "The pull request comment includes a **Feedback** link: *Mark a spot on the preview and comment*. Anyone with that link can click a point on the page and leave a comment, without a GitHub account.",
      },
      {
        ul: [
          "Each comment is saved with the preview and posted on the pull request, so developers see it where they work.",
          "You and your team also see the comments on the board: click the preview's name and look under **Feedback**.",
          "The link contains a key. Share it with the people you want comments from; without it, comments can't be read or added.",
          "If the Mayfly server posts to a chat channel, new feedback shows up there too (without the key).",
        ],
      },
    ],
  },
  {
    slug: "logs-and-usage",
    section: "Previews",
    title: "Logs, CPU and memory",
    summary: "Watch a preview build and run, live, and see how much CPU and memory it uses.",
    blocks: [
      {
        p: "Open a preview on the [Previews](/board) page and scroll to **Logs and usage**. It has three tabs.",
      },
      {
        ul: [
          "**Build log**: every line of the build as it happens, from downloading the code to the finished image. Mayfly's own steps start with `»`. After a build fails, its last lines stay here even once Mayfly restarts.",
          "**App output**: what your app prints to its console, as it prints it. It's kept while the preview sleeps, so you can see why a page was blank or an error only showed once the app ran. Mayfly keeps the last 300 lines.",
          "**CPU and memory**: two charts of the last two hours, read every 30 seconds while the preview is awake. A gap means the preview was asleep. Memory's chart tops out at the preview's limit; an app that reaches it may be stopped and started again, so pick a bigger [size](/docs/sizes-and-lifetimes) if it gets close.",
        ],
      },
      { p: "**Pause** holds the log still while you read (new lines are kept and appear when you resume). **Copy** copies what's shown. Scroll up and the log stops following; **Jump to newest** follows again." },
      { h2: "Who can see them" },
      {
        p: "Only you and your team, signed in, and the Mayfly admin. People with a preview's share link and other customers can't open its logs or charts. A live log checks again every minute that you still have access, and stops if you sign out or leave the team.",
      },
      { h2: "Secrets are hidden" },
      {
        p: "Before a line leaves the server, Mayfly replaces anything that looks like a secret with `[hidden]`:",
      },
      {
        ul: [
          "the values of your repository's [preview variables](/docs/preview-settings), build-time ones included",
          "passwords in connection strings, such as `postgres://app:[hidden]@db/app`",
          "values named like a secret: `API_KEY=`, `\"password\":`, `client_secret=`, `Authorization: Bearer ...`",
          "well-known token formats (GitHub, AWS, Stripe, Razorpay, Slack, Discord, Google, SendGrid, npm, JWTs) and private keys",
        ],
      },
      {
        note: "Hiding is a safety net, not a guarantee: a secret in a format Mayfly doesn't recognise can still show. Don't print secrets in your app or Dockerfile.",
      },
    ],
  },
  {
    slug: "sizes-and-lifetimes",
    section: "Previews",
    title: "Sizes, sleep and lifetimes",
    summary: "How much a preview can use, when it sleeps and how long it is kept.",
    blocks: [
      { h2: "Sizes" },
      { table: { head: ["Size", "Good for", "Counts as"], rows: [
        ["Small", "Static sites and light front ends (¼ CPU, 256 MB)", "½ hour per awake hour"],
        ["Standard", "Most web apps (½ CPU, 256 MB by default)", "1 hour per awake hour"],
        ["Large", "Heavier apps (1 CPU, 1 GB)", "2 hours per awake hour"],
      ] } },
      { p: "Each repository has a size for its previews, set in its preview settings. Large isn't available on Sandbox." },
      { h2: "Sleep" },
      { p: "Previews sleep after a quiet spell (set per repository). Asleep time is free. A preview can also be kept awake on chosen days and times, for example before a demo. To keep previews asleep at night and on weekends, set a [sleep schedule](/docs/sleep-schedules)." },
      { h2: "Lifetime" },
      {
        ul: [
          "Every preview has a lifetime (a default, or one set for the repository). A new commit resets it.",
          "Mayfly can post a warning on the pull request before a preview expires.",
          "A label on the pull request (by default `keep-preview`) stops its preview expiring while the pull request is open.",
          "To keep a preview longer, open it on [Previews](/board), choose 2, 4, 12 or 24 hours under **Keep it longer** and press **Extend**. Anyone in your team can. Mayfly may limit how many times, and how long a preview can be kept in all.",
        ],
      },
    ],
  },

  // ── Your apps ─────────────────────────────────────────────────────────────
  {
    slug: "supported-apps",
    section: "Your apps",
    title: "Apps Mayfly can build",
    summary: "Your own Dockerfile, or one Mayfly writes for common frameworks.",
    blocks: [
      { h2: "With a Dockerfile" },
      { p: "If the repository has a `Dockerfile` at the top (or in the app's folder), Mayfly always uses it. Any base image works (Node, Python, nginx, Go and so on) as long as the app listens on `$PORT` and doesn't need root." },
      { note: "Builds use Docker's classic builder, so BuildKit-only features such as `RUN --mount` and heredocs won't build." },
      { h2: "Without a Dockerfile" },
      { p: "Mayfly looks at the repository and writes a Dockerfile just for the build, without changing your code. The build log's first line says what it found." },
      { table: { head: ["App", "Found by", "How it runs"], rows: [
        ["Next.js", "`package.json`", "`next build`, then `next start`"],
        ["Vite, Create React App, Vue, Angular", "`package.json`", "Built, then served as static files"],
        ["Node.js server (Express, NestJS, TypeScript)", "`package.json`", "`start:prod`, `start`, `main`, or a common entry file"],
        ["Plain HTML site", "`index.html`", "Served as static files"],
        ["Flask, FastAPI", "`requirements.txt` (or a `Procfile` `web:` line)", "Started with its server"],
        ["Django", "`django` in `requirements.txt` and `manage.py`", "gunicorn"],
        ["Go", "`go.mod` with `main.go` (or one `cmd/<name>/main.go`)", "A small image with just the binary"],
        ["Spring Boot", "`pom.xml` or `build.gradle`", "Maven or Gradle build, Java 17, 21 or 25"],
      ] } },
      { p: "The Node version comes from `engines.node` in `package.json` (18, 20, 22 or 24; default 22)." },
      { h2: "App in a folder" },
      {
        p: "If the top of the repository isn't an app, Mayfly looks one folder down (`frontend/`, `web/`, `backend/` and so on) and builds only that folder. With several apps it prefers the website; if it would have to guess, it asks for a Dockerfile instead. Workspace monorepos are left alone, because their apps need the install at the top.",
      },
      { h2: "Backends answer while asleep" },
      { p: "A backend preview doesn't return the Waking up page to API calls. The request waits until the app is up, then gets its answer." },
    ],
  },
  {
    slug: "preview-settings",
    section: "Your apps",
    title: "Preview settings",
    summary: "Variables, a test database, size, folders and a start-up command for each repository.",
    blocks: [
      { p: "Each repository has its own preview settings. You set its variables and test database yourself; the Mayfly team sets the rest with you, so tell us what your app needs." },
      { h2: "Variables and secrets" },
      {
        p: "Values every preview gets, such as a test database URL, test API keys or `NEXT_PUBLIC_` values. The account owner and team admins set them on [Repositories](/repositories): click **Variables** next to a repository, add a name and value (or **Paste a .env file**), then **Save variables**.",
      },
      {
        ul: [
          "Values are encrypted before they're saved and are never shown again, to you, your team or anyone else. The list shows names and when each was saved. To change a value, type a new one; to drop it, **Remove** it and save.",
          "Only your account's previews of that repository get them. Other Mayfly clients can't see them, and they aren't written to logs.",
          "New previews use the saved values. A preview that is already open picks them up on its next commit, or when you rebuild it.",
          "Mark a variable **Needed while building** if the build uses it, like `NEXT_PUBLIC_` values. Those can end up inside the built app, so only tick it for values that aren't secret.",
          "Plain team members can't see or change variables. Every change shows on Team → Activity, by name only.",
        ],
      },
      { note: "Every pull request's code can read its preview's variables, so use test values only, never production secrets." },
      { h2: "App and start" },
      {
        ul: [
          "**Build from folder**: build only one folder, such as `backend` or `apps/web`.",
          "**Run before start**: a one-line command run once per new commit before the app starts, such as `npx prisma migrate deploy`. If it fails, the preview isn't started and its last lines are shown.",
          "**Open at**: the page previews open on, such as `/api-docs`.",
        ],
      },
      { h2: "A database for each preview" },
      {
        p: "Each preview can get its own fresh Postgres, MySQL or MongoDB database, loaded with your test data, so migrations and test data never touch another pull request's. The account owner and team admins set it on [Repositories](/repositories): click **Database** next to a repository, pick the kind, then choose what it starts with and **Save database**.",
      },
      {
        ul: [
          "**Starts with**: nothing (an empty database), or test data. For Postgres and MySQL, paste a SQL script that creates your tables and inserts rows; it runs once on each new database. For MongoDB, paste JSON like `{ \"users\": [ { \"name\": \"Ann\" } ] }`.",
          "Your app finds the address in `DATABASE_URL` (`MONGODB_URI` for MongoDB), or the name you choose. Migrations can run under **Run before start**.",
          "Every preview has its own database and its own login, which can reach only that database: not another pull request's, not another client's. Both are removed when the pull request closes.",
          "For Postgres, use plain SQL (`pg_dump --inserts` works), not psql commands such as `\\copy` or `COPY … FROM STDIN`.",
          "New previews get the database. A preview that is already open gets it on its next commit, or when it's rebuilt. Every change shows on Team → Activity.",
          "Which kinds you can choose depends on the server. If none show, [contact us](/contact).",
        ],
      },
      { note: "Use made-up test data only. It's saved with your settings, and the preview's code can read it." },
      { h2: "Checks" },
      {
        ul: [
          "**Smoke checks**: pages that must answer with a given status. The result is posted on the pull request as **Mayfly — Smoke test**.",
          "**Compare with production**: Mayfly screenshots the preview next to your live site and shows the differences.",
        ],
      },
    ],
  },
  {
    slug: "full-stack",
    section: "Your apps",
    title: "Website and backend together",
    summary: "One preview address for a front end and its API, built from the same commit.",
    blocks: [
      { p: "For a repository with a website and a backend side by side (say `frontend/` and `backend/`), each pull request can get both, behind one address." },
      {
        ul: [
          "Requests under the backend path (default `/api`) go to the backend, with the path unchanged. Everything else goes to the website. So browser code that calls `fetch(\"/api/items\")` talks to that pull request's backend, with no CORS setup.",
          "The website's server code reaches the backend at `PREVIEW_API_URL`.",
          "Both apps listen on `PORT` (3000), each in its own container, so a full-stack preview uses twice the memory of one app. They sleep and wake together.",
          "Both get the repository's variables and test database. **Run before start** runs in the backend.",
        ],
      },
      { p: "If the website has its own `/api` routes, pick a different backend path such as `/backend`." },
    ],
  },

  // ── Teams and billing ─────────────────────────────────────────────────────
  {
    slug: "teams",
    section: "Teams and billing",
    title: "Teams",
    summary: "Invite colleagues, give them roles and see who changed what.",
    blocks: [
      { p: "The person who created the account is its **owner**. On [Team](/team) the owner invites people, and everyone on the team sees the account's previews." },
      { h2: "Inviting someone" },
      {
        ol: [
          "On Team, enter their email and press **Invite**.",
          "Mayfly makes a one-time link that works for 7 days. Copy it and send it on WhatsApp, chat or email.",
          "They open the link and join with a password, or with the account they're already signed in to (if it's empty).",
        ],
      },
      { h2: "Roles" },
      { table: { head: ["", "Owner", "Admin", "Member"], rows: [
        ["See the team's previews", "Yes", "Yes", "Yes"],
        ["Invite people, cancel invites", "Yes", "Yes", "No"],
        ["Add credit, see payments and invoices", "Yes", "Yes", "No"],
        ["Change the plan and low-credit warning", "Yes", "No", "No"],
        ["Set up Discord and Slack alerts", "Yes", "No", "No"],
        ["Change roles, remove people", "Yes", "No", "No"],
      ] } },
      { h2: "Activity" },
      { p: "The owner and team admins see an **Activity** list on Team: invites made and cancelled, people joining, leaving or removed, role changes, payments, plan changes, warning changes and chat alerts turned on or off, with who did it and when." },
    ],
  },
  {
    slug: "plans-and-billing",
    section: "Teams and billing",
    title: "Plans and billing",
    summary: "Sandbox, Pay as you go and Enterprise; credit, usage and receipts.",
    blocks: [
      { h2: "Plans" },
      { table: { head: ["Plan", "Price", "Includes"], rows: [
        ["Sandbox", "Free", "1 repository, 2 previews at a time, 30 awake hours a month, Small or Standard"],
        ["Pay as you go", "₹1.50 / ₹3 / ₹6 per awake hour (Small / Standard / Large)", "No plan limits, no seat fees, billed by the second"],
        ["Enterprise", "Custom", "Volume rates, your own servers, help with setup"],
      ] } },
      { p: "Compare them on [Pricing](/pricing). Limits are checked when a new preview would start; running previews are never stopped by a plan change. Over a limit, the pull request gets a note saying why." },
      { p: "On the Sandbox you can have one repository, counting a request that is waiting for approval. Cancel a waiting request on [Repositories](/repositories) to ask for a different one, or move to Pay as you go to add more." },
      { h2: "Prepaid credit" },
      {
        p: "Pay as you go is paid from credit you add in advance on [Billing](/billing) (₹500, ₹1,000, ₹2,000 or your own amount), through Razorpay: UPI, cards, net banking or wallets. Each awake second comes off the credit at the size's rate. When credit runs out, new previews wait until more is added; running previews carry on.",
      },
      { p: "Set a **low-credit warning** on Billing so you hear before it runs out, and turn on [chat alerts](/docs/chat-alerts) to hear about it in Discord or Slack." },
      { h2: "Promo codes" },
      {
        p: "If the Mayfly team gave you a promo code, open **Add credit** from Billing, pick the amount, press **Have a promo code?** and apply it. A discount code lowers what you pay and you still get the full credit; the receipt and invoice show the amount you paid. A free-credit code adds its credit straight away, with no payment. Each account can use a code once. The account owner and team admins can apply codes.",
      },
      { h2: "Usage" },
      { p: "Billing shows this month's usage statement. **Download usage (CSV)** gives the last 31 days, per day and repository, for your own records." },
    ],
  },
  {
    slug: "chat-alerts",
    section: "Teams and billing",
    title: "Discord and Slack alerts",
    summary: "Get a message in your team chat when credit runs low or out, or a preview fails.",
    blocks: [
      { p: "Mayfly can post to your team's Discord or Slack channel, so nobody has to keep the Billing page open. The account owner sets it up on [Billing](/billing), under **Chat alerts**. You can use Discord, Slack or both." },
      { h2: "What you'll hear about" },
      {
        ul: [
          "**Credit is running low**: once, when prepaid credit falls to your low-credit warning amount.",
          "**Credit has run out**: once, when it reaches zero and new Pay as you go previews can't start.",
          "**A preview failed to build**: the repository, pull request, branch and the first line of the error.",
          "**A preview got stuck and was removed**: when a build didn't finish in time.",
        ],
      },
      { p: "Credit messages come once per dip. After you add credit, the next dip is announced again." },
      { h2: "Discord" },
      {
        ol: [
          "In Discord, open the channel's settings (the gear next to its name), then **Integrations** → **Webhooks** → **New Webhook**.",
          "Name it Mayfly, press **Copy Webhook URL**.",
          "On Billing → Chat alerts, paste it under Discord and press **Save**, then **Send test**.",
        ],
      },
      { h2: "Slack" },
      {
        ol: [
          "Go to api.slack.com/apps, press **Create New App** → **From scratch**, and pick your workspace.",
          "Open **Incoming Webhooks**, turn them on, press **Add New Webhook to Workspace** and choose the channel.",
          "Copy the link that starts with `https://hooks.slack.com/services/`, paste it under Slack on Billing, press **Save**, then **Send test**.",
        ],
      },
      { h2: "Keeping the link safe" },
      {
        p: "Anyone with a webhook link can post to that channel, so treat it like a password. Mayfly only accepts real Discord and Slack webhook links, only shows the start of a saved link, and only the account owner can see or change it. To stop alerts, press **Turn off**. If a link leaks, delete the webhook in Discord or Slack, make a new one and save it again.",
      },
      { note: "WhatsApp alerts aren't available yet." },
    ],
  },
  {
    slug: "sleep-schedules",
    section: "Teams and billing",
    title: "Sleep schedules",
    summary: "Keep previews asleep at night and on weekends, so they use less credit.",
    blocks: [
      { p: "You pay only for the hours a preview is awake. A sleep schedule sets quiet hours, in your own time zone, when your previews stay asleep even if someone opens one. Set it on [Billing](/billing), under **Sleep schedule**. The account owner and team admins can change it." },
      { h2: "Setting it up" },
      {
        ol: [
          "Tick **Use a sleep schedule**.",
          "Under **Nights**, choose when previews go to sleep and when they can wake, for example 20:00 to 08:00. Nights can cross midnight.",
          "Under **Days off**, tick the days to keep previews asleep all day, for example Sat and Sun.",
          "Check the time zone (it starts as your browser's) and press **Save schedule**.",
        ],
      },
      { p: "The card shows how many hours a week the schedule keeps previews asleep. Nights 20:00 to 08:00 plus weekends is about 108 of the week's 168 hours." },
      { h2: "What happens in quiet hours" },
      {
        ul: [
          "Within a minute of quiet hours starting, Mayfly puts your previews to sleep. Asleep time is free.",
          "Opening a preview shows an **Asleep on schedule** page with the time it can wake, instead of waking it.",
          "Keep awake, awake hours and planned wakes don't wake previews in quiet hours.",
          "A push still builds its preview, so it's ready in the morning. It goes to sleep right after the build.",
          "When quiet hours end, previews wake as usual the next time someone opens one.",
        ],
      },
      { h2: "Waking early" },
      { p: "Need a preview tonight? While previews are asleep on schedule, Billing shows **Wake for 1 h**, **2 h** and **4 h**. Previews can then wake on a visit until that time. **Back to sleep now** ends it early. Every change, and every early wake, is listed in your team's activity log." },
      { note: "The sleep schedule works alongside your monthly spending limit. Whichever applies keeps previews asleep." },
    ],
  },
  {
    slug: "invoices",
    section: "Teams and billing",
    title: "Receipts and GST invoices",
    summary: "A receipt for every payment, and a tax invoice when invoicing is set up.",
    blocks: [
      { p: "Every payment on Billing has a **Receipt**: a page with the business details, your details and the payment, which you can print or save as PDF. When the Mayfly team has set up invoicing, each payment also has an **Invoice**: a printable page you can save as PDF, numbered per Indian financial year." },
      { h2: "Your GST details" },
      { p: "On Billing, add your business name, address and GSTIN. They're printed on your invoices. A client in another state is charged IGST; in the same state, CGST and SGST." },
      { note: "Test payments get a test invoice, marked as not a tax invoice." },
    ],
  },

  // ── Your account ──────────────────────────────────────────────────────────
  {
    slug: "signing-in",
    section: "Your account",
    title: "Signing in and staying safe",
    summary: "Passwords, two-step sign-in, automatic sign-out and what to do if you forget your password.",
    blocks: [
      { h2: "Ways to sign in" },
      { p: "Sign in with your email and password, or with GitHub or Google if the server has them turned on." },
      { h2: "Automatic sign-out" },
      {
        ul: [
          "After **30 minutes** without activity you're signed out.",
          "Closing the browser, or closing the last Mayfly tab, signs you out. Reloading a page or opening a second tab doesn't.",
        ],
      },
      { h2: "Change your password" },
      { p: "Open [Your account](/account) from the account menu, enter your current password and a new one." },
      { h2: "Two-step sign-in" },
      {
        p: "Two-step sign-in asks for a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password and others) after your password, email link, GitHub or Google. Someone who learns your password still can't get in. It's optional and set per person, so each team member turns it on for themselves.",
      },
      {
        ol: [
          "Open [Your account](/account) from the account menu and press **Set up two-step sign-in**.",
          "In your authenticator app, choose **Add** → **Enter a setup key** and type the key Mayfly shows (or tap **Open in authenticator app** on your phone).",
          "Type the 6-digit code the app shows and press **Turn on**.",
          "Save the **ten recovery codes** Mayfly shows (copy or download them). They're shown only once.",
        ],
      },
      {
        p: "Turning it on signs you out everywhere else. From then on, after your password, email link, GitHub or Google, Mayfly asks for the newest code from the app. Codes change every 30 seconds and each works once.",
      },
      { h2: "Lost your phone" },
      {
        ul: [
          "On the code page, choose **Lost your phone? Use a recovery code** and type one of your saved codes. Each works once; Mayfly tells you how many are left.",
          "Signed in on a new phone? Turn two-step off and on again to move it, or make **New recovery codes** (the old ones stop working).",
          "No phone and no recovery codes? [Contact us](/contact). Once we've checked it's really you, we turn two-step sign-in off for your account so you can sign in and set it up again.",
        ],
      },
      { h2: "Forgot your password" },
      {
        p: "[Contact us](/contact). We'll send you a one-time reset link that works for 24 hours. Open it, choose a new password, and you're signed in.",
      },
      { h2: "Paused accounts" },
      { p: "If an account is paused, nobody on it can sign in or start new previews, and running previews are put to sleep. Nothing is deleted. Contact us to resume it." },
    ],
  },

  // ── Administration ────────────────────────────────────────────────────────
  {
    slug: "admin-overview",
    section: "Administration",
    title: "Running Mayfly for clients",
    summary: "For the person who runs the Mayfly server: accounts, money and housekeeping.",
    blocks: [
      { p: "Admins sign in at [Admin sign-in](/signin?tab=admin) with the server's admin token (`MAYFLY_ADMIN_TOKEN`). The admin token is separate from client accounts." },
      { h2: "Accounts" },
      {
        ul: [
          "**Add client** (top of Accounts): make an account for a client with their email and a password.",
          "**Give a repository** to an account, or free it.",
          "**Set password** or make a **Reset link** (24 hours) to send on WhatsApp. A client with two-step sign-in on still needs their code after a reset.",
          "**Reset two-step** (shown when a client has **Two-step on**): turns off two-step sign-in for someone who lost their phone and recovery codes, and signs them out everywhere. Check it's really them first, for example by calling a number you already know. It's recorded in their account activity.",
          "**Pause / Resume** a client: they can't sign in or start previews, and running previews are put to sleep.",
          "**Delete** a client for good (type DELETE to confirm): they can't sign in, their repositories go back to the server and running previews sleep. Their payments stay in Revenue and GST invoices. Delete a client's team members first.",
        ],
      },
      { h2: "Money" },
      {
        ul: [
          "**Revenue**: money taken, credit used and unused, active clients and top spenders. Test payments are left out unless you include them.",
          "**Payments**: every payment, with receipts and invoices.",
          "**Promo codes**: make a code for a percent off credit top-ups (1 to 90%) or for free credit (no payment), with an optional last day and total number of uses. Each client account can use a code once. See who used each code and how much it gave; turn a code off at any time, or delete one nobody has used.",
          "**GST invoices**: your business details, and a monthly summary for your GST return with a CSV download.",
        ],
      },
      { h2: "Account activity" },
      { p: "Every client account's invites, joins, role changes, payments and plan changes, newest first, with a filter by account." },
      { h2: "Keeping things tidy" },
      {
        ul: [
          "**Lifetime rules**: default lifetime and sleep, per-repository rules, the keep label and expiry warnings.",
          "**Preview settings**: per-repository variables, size, folders, database and checks.",
          "**Cost**: a monthly budget with a warning at 80% and an optional pause at 100%, cost by repository or team, and awake hours.",
          "**Health & ops**: server CPU, memory and disk, Docker, and the clean-up loop.",
          "**Messages**: what people sent on Contact us.",
        ],
      },
    ],
  },
  {
    slug: "github",
    section: "Administration",
    title: "Connecting GitHub",
    summary: "A GitHub App, or a webhook and token, so pull requests create previews.",
    blocks: [
      { h2: "GitHub App (recommended)" },
      {
        p: "Create a GitHub App for your Mayfly server and install it on the repositories that should get previews. A new repository then needs nothing else: install the app on it. Repositories installed by someone without a Mayfly account are kept for them and become theirs when they first sign in with GitHub.",
      },
      { p: "The step-by-step guide is in `deploy/aws/README.md`, under **Use the GitHub App**." },
      { h2: "Webhook and token" },
      {
        ol: [
          "Set `GITHUB_WEBHOOK_SECRET` and `PREVIEW_BASE_URL` (Mayfly's public address).",
          "Add a webhook on the repository to `<PREVIEW_BASE_URL>/api/webhooks/github`, content type `application/json`, the same secret, and the **Pull requests** event.",
          "Set `GITHUB_TOKEN` so Mayfly can post the **Mayfly — Preview** check and the pull request comment. It needs commit status write and pull request comments.",
          "List the repositories in `PREVIEW_REPOS` (`owner/name`, comma-separated).",
        ],
      },
      { p: "A delivery with a missing or wrong signature is refused and creates nothing." },
    ],
  },
  {
    slug: "payments-setup",
    section: "Administration",
    title: "Setting up payments",
    summary: "Razorpay keys, the webhook, and test mode.",
    blocks: [
      {
        ol: [
          "In the Razorpay Dashboard, generate API keys (test keys start with `rzp_test_`). Copy the secret straight away; it's shown once.",
          "On the server, add `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` to `.env.local` (never in the repository or a chat), then restart Mayfly.",
          "Recommended: add a Razorpay webhook to `https://<your Mayfly>/api/webhooks/razorpay` with `order.paid` and `payment.captured`, and put its secret in `RAZORPAY_WEBHOOK_SECRET`. Credit is then added even if someone closes the tab mid-payment.",
        ],
      },
      { p: "In test mode, pay with the UPI ID `success@razorpay`. Mayfly checks Razorpay's signature on the server and adds each payment once." },
      { note: "Live keys (`rzp_live_…`) take real money and are refused unless `RAZORPAY_ALLOW_LIVE=true`." },
      { h2: "GST invoices" },
      { p: "In Admin → **GST invoices**, enter your business name, address, GSTIN and SAC code, and choose whether prices include GST. Invoices appear on Billing and Payments once these are saved." },
    ],
  },

  // ── Self-hosting ──────────────────────────────────────────────────────────
  {
    slug: "self-hosting",
    section: "Self-hosting",
    title: "Running your own server",
    summary: "Install Mayfly on an AWS (or any Linux) server with Docker.",
    blocks: [
      { p: "Mayfly runs on one Linux server with Docker. The AWS guide in `deploy/aws/README.md` installs Docker, sets up HTTPS and starts Mayfly." },
      { h2: "Updating" },
      { p: "Pull the latest code and run the setup script again. It keeps your `.env.local`." },
      { code: "cd ~/mayfly && git pull && bash deploy/aws/setup.sh" },
      { h2: "Backups" },
      {
        p: "Once a day Mayfly saves its state to `data/backups` and keeps the newest seven. Admins can take one now and download it from the Admin page. These sit on the same disk, so download one now and then or snapshot the disk.",
      },
      { h2: "Alerts" },
      {
        p: "Set `ALERT_WEBHOOK_URL` to a Slack, Discord or Google Chat webhook and Mayfly posts when a build fails, disk runs low, Docker stops answering, the server restarts, or a preview is ready. This is the admin's own channel; each client can also set their own Discord or Slack on Billing (see [Discord and Slack alerts](/docs/chat-alerts)).",
      },
    ],
  },
  {
    slug: "configuration",
    section: "Self-hosting",
    title: "Configuration reference",
    summary: "The main settings in .env.local.",
    blocks: [
      { p: "Settings live in `.env.local` on the server, which stays out of the repository and the Docker image." },
      { table: { head: ["Setting", "What it does"], rows: [
        ["`PREVIEW_BASE_URL`", "Mayfly's public address, used in preview links."],
        ["`MAYFLY_ADMIN_TOKEN`", "The admin token. Generate one with `openssl rand -hex 32`."],
        ["`MAYFLY_SESSION_SECRET`", "Signs sign-in cookies."],
        ["`MAYFLY_SECRETS_KEY`", "Encrypts preview variables. Changing it makes saved values unreadable."],
        ["`PREVIEW_RUNTIME`", "`docker` builds and runs real pull requests."],
        ["`PREVIEW_REPOS`", "Repositories allowed to build (`owner/name`, comma-separated)."],
        ["`PREVIEW_TTL_HOURS`", "Default lifetime, in hours. A new commit resets it."],
        ["`PREVIEW_SLEEP_SECONDS`", "Default quiet time before a preview sleeps."],
        ["`MAX_CONCURRENT_ENVIRONMENTS`", "Refuse new previews once this many are live."],
        ["`PREVIEW_MEMORY`, `PREVIEW_CPUS`", "Default limits for each preview container."],
        ["`PREVIEW_PASSWORD`", "Optional password for every preview link."],
        ["`PREVIEW_CUSTOM_DOMAINS`", "`1` lets clients open previews on their own verified domain (needs the Caddyfile's on-demand HTTPS)."],
        ["`MONGODB_URI`", "Store state in MongoDB instead of `data/state.json`."],
        ["`PREVIEW_DB_POSTGRES_URL`, `PREVIEW_DB_MYSQL_URL`, `PREVIEW_DB_MONGO_URL`", "Admin logins to dedicated database servers, for a database per preview. `setup.sh --preview-databases` starts Postgres and MySQL ones on AWS."],
        ["`GITHUB_WEBHOOK_SECRET`, `GITHUB_TOKEN`", "GitHub webhook signature, and posting checks and comments."],
        ["`GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`", "Turn on Sign in with GitHub."],
        ["`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`", "Turn on Sign in with Google. The redirect URI is `https://<your Mayfly>/api/auth/google/callback`."],
        ["`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`", "Payments."],
        ["`ALERT_WEBHOOK_URL`", "Chat channel for alerts."],
        ["`DEMO_PREVIEW`", "Keep one preview (`\"owner/repo#N\"`) for visitors to try."],
      ] } },
      { p: "After changing `.env.local`, run the setup script again so Mayfly restarts with the new values." },
    ],
  },
];

export function docHref(page: DocPage) {
  return page.slug ? `/docs/${page.slug}` : "/docs";
}

export function findDoc(slug: string) {
  return DOC_PAGES.find((page) => page.slug === slug) ?? null;
}

/** The page's h2 headings, with the ids the page uses for them (for "On this page"). */
export function docHeadings(page: DocPage) {
  const seen = new Map<string, number>();
  const out: { id: string; text: string }[] = [];
  for (const block of page.blocks) {
    if (!("h2" in block)) continue;
    out.push({ id: headingId(block.h2, seen), text: block.h2 });
  }
  return out;
}

export function headingId(text: string, seen: Map<string, number>) {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
  const n = seen.get(base) ?? 0;
  seen.set(base, n + 1);
  return n ? `${base}-${n + 1}` : base;
}

/** Plain text of a page, for search. */
export function docText(page: DocPage) {
  const parts: string[] = [page.title, page.summary];
  for (const block of page.blocks) {
    if ("h2" in block) parts.push(block.h2);
    else if ("h3" in block) parts.push(block.h3);
    else if ("p" in block) parts.push(block.p);
    else if ("note" in block) parts.push(block.note);
    else if ("code" in block) parts.push(block.code);
    else if ("ul" in block) parts.push(...block.ul);
    else if ("ol" in block) parts.push(...block.ol);
    else if ("table" in block) parts.push(...block.table.head, ...block.table.rows.flat());
    else if ("image" in block) parts.push(block.image.alt);
    else if ("video" in block) parts.push(block.video.title, ...block.video.transcript);
    else if ("cards" in block) parts.push(...block.cards.map((c) => `${c.title} ${c.text}`));
  }
  return parts.join(" ").replace(/[*`[\]]/g, "").replace(/\(\/[^)]*\)/g, "");
}
