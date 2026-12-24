import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_COOKIE, sessionIsValid } from "@/lib/admin";
import { loadState } from "@/lib/store";

/**
 * Admin pages run in the site renderer, which has not yet read the saved session version or two-step secret.
 * Load that state first, or a cookie the API just accepted is rejected and the page sends you to sign-in.
 */
export async function requireAdminPage(nextPath: string) {
  await loadState();
  const jar = await cookies();
  const value = jar.get(ADMIN_COOKIE)?.value ?? "";
  const token = (process.env["MAYFLY_ADMIN_TOKEN"] ?? "").trim();
  if (!token || !sessionIsValid(value, token)) {
    redirect(`/signin?tab=admin&next=${encodeURIComponent(nextPath)}`);
  }
}
