/**
 * Mayfly's viewer page for a preview: /p/<owner>/<name>/<pr> → /view/<owner>/<name>/<pr>. The viewer shows Mayfly's
 * bar (screen sizes, Reload, Full screen, Back) with the app framed below. No imports, so the browser bundle and the
 * server can both use it.
 */

const PREVIEW_PATH = /^\/p\/([^/]+)\/([^/]+)\/(\d{1,9})\/?$/;

/** The viewer's path for a preview link (full URL or path), or null when it isn't a /p/ preview link. */
export function viewerPathFor(url: string | null | undefined): string | null {
  if (!url) return null;
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    // Already a path.
  }
  const match = PREVIEW_PATH.exec(path);
  return match ? `/view/${match[1]}/${match[2]}/${match[3]}` : null;
}

/** The viewer's full address for a preview's full address, or null when it isn't a /p/ preview link. */
export function viewerUrlFor(url: string | null | undefined): string | null {
  const path = viewerPathFor(url);
  if (!path || !url) return null;
  try {
    return new URL(path, url).href;
  } catch {
    return null;
  }
}
