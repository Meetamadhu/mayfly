/** The admin dashboard: where an admin lands after signing in. */
export const ADMIN_HOME = "/admin";

/**
 * Where to go after an admin signs in: the dashboard, unless they were sent to sign in from an admin's page (a
 * sign-in that ran out, a saved link). `openedOnAdmin` says the address opened the Admin tab itself; when they came
 * for the client form and then chose Admin, ?next= was meant for clients, so only an /admin page counts.
 * The home page and the plain Previews board count as "nowhere in particular".
 */
export function afterAdminSignIn(next: string | null, openedOnAdmin = true) {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.length > 300) return ADMIN_HOME;
  if (/[\u0000-\u001f]/.test(next) || /^\/(signin|admin\/login)(?:[/?#]|$)/.test(next) || next.startsWith("/api/")) return ADMIN_HOME;
  if (next === "/" || next === "/board") return ADMIN_HOME;
  if (!openedOnAdmin && !/^\/admin(?:[/?#]|$)/.test(next)) return ADMIN_HOME;
  return next;
}
