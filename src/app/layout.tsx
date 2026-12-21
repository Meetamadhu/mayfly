import type { Metadata, Viewport } from "next";
import { APP_THEME, iconUrl } from "@/lib/app-icons";
import { APP_MODE_SCRIPT } from "@/lib/app-mode";
import { IBM_Plex_Mono, Schibsted_Grotesk } from "next/font/google";
import Script from "next/script";
import { headers } from "next/headers";
import { SignupTracker } from "@/components/signup-tracker";
import { INTERNAL_TRAFFIC_KEY } from "@/lib/analytics-events";
import { gaMeasurementId, googleSiteVerification } from "@/lib/site-analytics";
import { siteForPages } from "@/lib/site-bridge";
import { emptySiteSections } from "@/lib/site-content";
import "./globals.css";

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
  const image = {
    url: "/media/mayfly-intro-poster.jpg",
    width: 848,
    height: 480,
    alt: "Mayfly: every pull request deserves its own environment.",
  };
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
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image.url],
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
  // Website pages with nothing real to show yet (no posts, no real jobs, clients or reviews): their links
  // are left out of the header and footer until there is (globals.css, "data-site-empty").
  const empty = emptySiteSections(await siteForPages()).join(" ");
  const gaId = gaMeasurementId();
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} data-site-empty={empty || undefined} suppressHydrationWarning>
      <body>
        <Script id="mayfly-theme" strategy="beforeInteractive" nonce={nonce}>
          {`try{var t=localStorage.getItem("mayfly-theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){}`}
        </Script>
        {/* Inside the Android app, mark the page before it paints so app screens never flash the website. */}
        <Script id="mayfly-app-mode" strategy="beforeInteractive" nonce={nonce}>
          {APP_MODE_SCRIPT}
        </Script>
        {gaId ? (
          <>
            <Script id="mayfly-ga" src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" nonce={nonce} />
            <Script id="mayfly-ga-config" strategy="afterInteractive" nonce={nonce}>
              {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("js",new Date());var mi=/^(localhost|127\\.0\\.0\\.1)$/.test(location.hostname);try{mi=mi||localStorage.getItem("${INTERNAL_TRAFFIC_KEY}")==="1"}catch(e){}gtag("config","${gaId}",mi?{traffic_type:"internal"}:{});`}
            </Script>
          </>
        ) : null}
        {children}
        <SignupTracker />
      </body>
    </html>
  );
}
