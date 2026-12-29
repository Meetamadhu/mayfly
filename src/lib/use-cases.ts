/**
 * What the Clients and Testimonials pages show until the first real entry is published: how a kind of team, or a
 * person on it, could use Mayfly. Only describe what the product does. No names, companies, quotes or results, so
 * nothing here can be taken for a real customer.
 */
export type UseCase = { title: string; text: string; feature: string; href: string };

export const TEAM_USES: UseCase[] = [
  {
    title: "Startups",
    text: "Let the whole team try a new feature before it's merged. The preview sleeps between visits, so a quiet week costs little.",
    feature: "See what it costs",
    href: "/pricing",
  },
  {
    title: "Agencies",
    text: "Send a client a share link to the change itself, not a screenshot. They can look before it goes live.",
    feature: "How reviews work",
    href: "/docs/feedback",
  },
  {
    title: "Product teams",
    text: "Give every pull request its own preview, so several features can be reviewed at once without sharing one staging server.",
    feature: "See how it works",
    href: "/#how",
  },
  {
    title: "Side projects",
    text: "Connect one project on the free Sandbox, with 30 awake hours a month and no card. No Dockerfile yet? Mayfly writes one for common web apps.",
    feature: "Start with the quickstart",
    href: "/docs/quickstart",
  },
];

export const ROLE_USES: UseCase[] = [
  {
    title: "Developers",
    text: "Open a pull request and Mayfly posts one comment with the preview link. New commits update the same preview.",
    feature: "Read the quickstart",
    href: "/docs/quickstart",
  },
  {
    title: "Designers",
    text: "Check spacing, copy and colours on the running page, then pin feedback to the exact spot.",
    feature: "How reviews work",
    href: "/docs/feedback",
  },
  {
    title: "Testers",
    text: "Test one change on its own preview, before it's merged and mixed with everyone else's work.",
    feature: "How previews work",
    href: "/#how",
  },
  {
    title: "Product managers",
    text: "Open the link and try the feature yourself, with nothing to install and no need to wait for a demo call.",
    feature: "Add your team",
    href: "/docs/teams",
  },
  {
    title: "Clients and stakeholders",
    text: "Open a share link to see the change before it goes live. No GitHub account needed.",
    feature: "How reviews work",
    href: "/docs/feedback",
  },
  {
    title: "Whoever pays the bill",
    text: "Pay only while a preview is awake, billed by the second, and set a monthly spending limit.",
    feature: "Estimate your bill",
    href: "/pricing#calculator",
  },
];
