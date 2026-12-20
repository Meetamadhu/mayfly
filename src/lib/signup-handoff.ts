/**
 * After a new account is made, the browser goes to /signin?created=1 to sign in. The email is handed over in this
 * tab's sessionStorage (never the address bar) so the sign-in form can be prefilled, and is removed once read.
 */

const KEY = "mayfly-created-email";

export function createdSignInUrl(next: string, email?: string) {
  if (email) {
    try {
      window.sessionStorage.setItem(KEY, email);
    } catch {
      // No storage: the form just starts empty.
    }
  }
  return `/signin?created=1&next=${encodeURIComponent(next)}`;
}

export function takeCreatedEmail(): string {
  try {
    const email = window.sessionStorage.getItem(KEY) ?? "";
    window.sessionStorage.removeItem(KEY);
    return email;
  } catch {
    return "";
  }
}
