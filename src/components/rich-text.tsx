import type { ReactNode } from "react";
import { mediaUrl, parseRich, type Inline } from "@/lib/rich-text";

/** Website text written with simple formatting (see src/lib/rich-text.ts). Everything is drawn as text by React. */
export function RichText({ source, className }: { source: unknown; className?: string }) {
  if (typeof source !== "string" || !source.trim()) return null;
  const blocks = parseRich(source);
  return (
    <div className={className ? `ws-rich ${className}` : "ws-rich"}>
      {blocks.map((block, index) => {
        switch (block.t) {
          case "h2":
            return <h2 key={index}>{inline(block.c)}</h2>;
          case "h3":
            return <h3 key={index}>{inline(block.c)}</h3>;
          case "quote":
            return <blockquote key={index}>{inline(block.c)}</blockquote>;
          case "ul":
            return (
              <ul key={index}>
                {block.items.map((item, i) => (
                  <li key={i}>{inline(item)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={index}>
                {block.items.map((item, i) => (
                  <li key={i}>{inline(item)}</li>
                ))}
              </ol>
            );
          case "img":
            // eslint-disable-next-line @next/next/no-img-element
            return <img key={index} src={mediaUrl(block.file)} alt={block.alt} loading="lazy" />;
          default:
            return <p key={index}>{inline(block.c)}</p>;
        }
      })}
    </div>
  );
}

function inline(parts: Inline[]): ReactNode[] {
  return parts.map((part, index) => {
    switch (part.t) {
      case "text":
        return part.v;
      case "br":
        return <br key={index} />;
      case "b":
        return <strong key={index}>{inline(part.c)}</strong>;
      case "i":
        return <em key={index}>{inline(part.c)}</em>;
      case "code":
        return <code key={index}>{part.v}</code>;
      case "a": {
        const external = /^https?:/.test(part.href);
        return (
          <a key={index} href={part.href} {...(external ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}>
            {inline(part.c)}
          </a>
        );
      }
    }
  });
}
