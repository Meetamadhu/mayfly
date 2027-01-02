import type { Metadata, Viewport } from "next";
import { APP_THEME, iconUrl } from "@/lib/app-icons";
import { APP_MODE_SCRIPT } from "@/lib/app-mode";
import { IBM_Plex_Mono, Schibsted_Grotesk } from "next/font/google";
import Script from "next/script";
import { headers } from "next/headers";
import { WelcomeDialog } from "@/components/account-created";
import { SignupTracker } from "@/components/signup-tracker";
import { VisitTracker } from "@/components/visit-tracker";
import { gaConfigScript } from "@/lib/analytics-events";
import { gaMeasurementId, googleSiteVerification } from "@/lib/site-analytics";
import { siteForPages } from "@/lib/site-bridge";
import { RealEntriesProvider } from "@/components/site-labels";
import { emptySiteSections } from "@/lib/site-content";
import { SHARE_IMAGE } from "@/lib/social";
import "./globals.css";
import "./landing-home.css";
import "./admin-dashboard.css";
import "./admin-overview.css";
import "./accounts.css";
import "./analytics.css";
import "./admin-tools.css";
import "./chat.css";

// One grotesque with some character for everything people read; Plex Mono only for commits and branches.
const sans = Schibsted_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
});

export async function generateMetadata(): Promise<Metadata> {
  // Icons are listed only once their files exist in public/icons (see src/lib/app-icons.ts).
  const icon = [iconUrl("faviconSvg"), iconUrl("favicon32"), iconUrl("favicon16")].filter((url): url is string => Boolean(url));
  const apple = iconUrl("apple");
  const headerList = await headers();
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host") ?? "localhost:3000";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  const metadataBase = new URL(`${proto}://${host}`);
  const title = "Mayfly: Sleeping preview environments for pull requests";
  const description = "Pull request previews that sleep when nobody has visited, wake on the next visit, and are removed when the pull request closes.";
  const verification = googleSiteVerification();
  return {
    metadataBase,
    ...(verification ? { verification: { google: verification } } : {}),
    title,
    description,
    applicationName: "Mayfly",
    manifest: "/manifest.webmanifest",
    appleWebApp: { capable: true, title: "Mayfly", statusBarStyle: "black-translucent" },
    openGraph: {
      title,
      description,
      siteName: "Mayfly",
      type: "website",
      images: [SHARE_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [SHARE_IMAGE.url],
    },
    ...(icon.length || apple ? { icons: { ...(icon.length ? { icon } : {}), ...(apple ? { apple } : {}) } } : {}),
  };
}

// The phone's status bar follows the page: navy in dark mode, the light background otherwise.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: APP_THEME },
    { media: "(prefers-color-scheme: light)", color: "#e8f0ec" },
  ],
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // The server's script nonce (server/middleware/site-headers.ts). Reading it also renders every page per request,
  // which a nonce needs.
  const nonce = (await headers()).get("x-mayfly-nonce") ?? undefined;
  // With no blog posts, the Blog link is left out of the header and footer (globals.css, "data-site-empty").
  const site = await siteForPages();
  const empty = emptySiteSections(site).join(" ");
  const gaId = gaMeasurementId();
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} data-site-empty={empty || undefined} suppressHydrationWarning>
      <body>
        <Script id="mayfly-theme" strategy="beforeInteractive" nonce={nonce}>
          {`try{var t=localStorage.getItem("mayfly-theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){}`}
        </Script>
        {/* The admin menu stays open from page to page. A plain script, since next/script can run after the first paint,
            which would show the page without the menu for a moment. Its second part lets a page slide in only when both
            it and the page before it are in the admin menu (admin-dashboard.css). */}
        <script
          id="mayfly-admin-menu"
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: `try{if(localStorage.getItem("mayfly-admin-menu")==="open"&&!matchMedia("(max-width: 1100px)").matches)document.documentElement.dataset.adminMenu="open"}catch(e){}addEventListener("pageswap",function(e){if(!e.viewTransition)return;var to="";try{to=new URL(e.activation.entry.url).pathname}catch(x){}var links=document.querySelectorAll(".md-nav a");for(var i=0;i<links.length;i++)if(links[i].pathname===to)return;e.viewTransition.skipTransition()})`,
          }}
        />
        {/* Inside the Android app, mark the page before it paints so app screens never flash the website. */}
        <Script id="mayfly-app-mode" strategy="beforeInteractive" nonce={nonce}>
          {APP_MODE_SCRIPT}
        </Script>
        {gaId ? (
          <>
            <Script id="mayfly-ga" src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" nonce={nonce} />
            <Script id="mayfly-ga-config" strategy="afterInteractive" nonce={nonce}>
              {gaConfigScript(gaId)}
            </Script>
          </>
        ) : null}
        <RealEntriesProvider clients={site.clients.length > 0} testimonials={site.testimonials.length > 0}>
          {children}
        </RealEntriesProvider>
        <VisitTracker />
        <SignupTracker />
        <WelcomeDialog />
      </body>
    </html>
  );
}
