import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BlogPostPage } from "@/components/site-pages";
import { siteForPages } from "@/lib/site-bridge";

type Props = { params: Promise<{ slug: string }> };

async function find(params: Props["params"]) {
  const { slug } = await params;
  const site = await siteForPages();
  return { site, post: site.posts.find((item) => item.slug === slug) };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { post } = await find(params);
  if (!post) return { title: "Post not found · Mayfly" };
  return { title: `${String(post.title)} · Mayfly`, description: String(post.summary ?? "") };
}

export default async function Page({ params }: Props) {
  const { site, post } = await find(params);
  if (!post) notFound();
  return <BlogPostPage site={site} post={post} />;
}
