/** Line icons for the sign-in page: its tabs, badge and fields. Decoration only, so hidden from screen readers. */
const PATHS = {
  signin: "M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l4 4-4 4M14 12H4",
  signup: "M10 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8M3 20.5c.4-3.6 3.2-6 7-6 1.3 0 2.5.3 3.5.8M18 14.5v6M15 17.5h6",
  admin: "M8 19.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9M11.2 11.8 19.5 3.5M16 7l3 3M13.5 9.5l2 2",
  name: "M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4.5 20.5c.5-3.6 3.5-6 7.5-6s7 2.4 7.5 6",
  email: "M4 5.5h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1M3.5 7l8.5 6 8.5-6",
  password: "M6 10.5h12a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19v-7A1.5 1.5 0 0 1 6 10.5M8 10.5V7.5a4 4 0 0 1 8 0v3",
  show: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
  hide: "M10 5.7a9 9 0 0 1 2-.2c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.7 3.5M6.3 7.3A15.5 15.5 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.6-1.3M9.9 9.9a3 3 0 0 0 4.2 4.2M3.5 3.5l17 17",
} as const;

export type SignInIconName = keyof typeof PATHS;

export function SignInIcon({ name, size = 20 }: { name: SignInIconName; size?: number }) {
  return (
    <svg className="si-icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
