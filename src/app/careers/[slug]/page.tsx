import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JobPage } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

type Props = { params: Promise<{ slug: string }> };

async function find(params: Props["params"]) {
  const { slug } = await params;
  return (await siteForPages()).jobs.find((item) => item.slug === slug);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const job = await find(params);
  if (!job) return { title: "Job not found · Mayfly" };
  return { title: `${String(job.title)} · Careers · Mayfly`, description: String(job.summary ?? "") };
}

export default async function Page({ params }: Props) {
  const job = await find(params);
  if (!job) notFound();
  return <JobPage job={job} />;
}
