import { defaultSite, illustratedPosts, postDate, publicSite, type PublicSite } from "./site-content";

/**
 * The website's published content, for the Next.js pages. The Mayfly server (server/index.ts) hands over its loader
 * when it starts, so pages read the same content as the editor, with every update showing on the next page load.
 * Without the server (a page built on its own), the starting content is shown.
 */
/** Illustrated articles are part of the blog even when a saved copy of the site predates them. */
function withIllustratedPosts(site: PublicSite): PublicSite {
  const have = new Set(site.posts.map((post) => post.id));
  const extra = illustratedPosts().filter((post) => !have.has(post.id));
  if (!extra.length) return site;
  return { ...site, posts: [...extra, ...site.posts].sort((a, b) => postDate(b).localeCompare(postDate(a))) };
}

export async function siteForPages(): Promise<PublicSite> {
  const bridge = (globalThis as unknown as { __mayflySiteBridge?: () => Promise<PublicSite> }).__mayflySiteBridge;
  if (bridge) {
    try {
      return withIllustratedPosts(await bridge());
    } catch (error) {
      console.error("Could not read the website's content", error instanceof Error ? error.message : error);
    }
  }
  return publicSite(defaultSite());
}
