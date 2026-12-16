import { defaultSite, publicSite, type PublicSite } from "./site-content";

/**
 * The website's published content, for the Next.js pages. The Mayfly server (server/index.ts) hands over its loader
 * when it starts, so pages read the same content as the editor, with every update showing on the next page load.
 * Without the server (a page built on its own), the starting content is shown.
 */
export async function siteForPages(): Promise<PublicSite> {
  const bridge = (globalThis as unknown as { __mayflySiteBridge?: () => Promise<PublicSite> }).__mayflySiteBridge;
  if (bridge) {
    try {
      return await bridge();
    } catch (error) {
      console.error("Could not read the website's content", error instanceof Error ? error.message : error);
    }
  }
  return publicSite(defaultSite());
}
