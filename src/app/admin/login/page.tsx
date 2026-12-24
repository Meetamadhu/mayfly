import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** The old admin sign-in address. The form is the Admin tab of /signin; saved links keep working and keep ?next=. */
export default async function AdminLoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const to = new URLSearchParams({ tab: "admin" });
  for (const key of ["next", "idle", "closed"]) {
    const value = params[key];
    if (typeof value === "string") to.set(key, value);
  }
  redirect(`/signin?${to}`);
}
