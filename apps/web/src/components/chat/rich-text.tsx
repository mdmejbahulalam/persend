import { type RichNode, SAFE_LINK } from "@persend/shared";
import type { ReactNode } from "react";
import { PersonLink } from "../person-link";

/** Renders a stored document as elements. Nothing is ever interpreted as HTML. */
export function RichText({ node }: { node: RichNode }): ReactNode {
  const children = node.content?.map((child, i) => <RichText key={i} node={child} />);
  switch (node.type) {
    case "doc": return <div className="rich">{children}</div>;
    case "paragraph": return <p>{children ?? <br />}</p>;
    case "bulletList": return <ul>{children}</ul>;
    case "orderedList": return <ol>{children}</ol>;
    case "listItem": return <li>{children}</li>;
    case "blockquote": return <blockquote>{children}</blockquote>;
    case "codeBlock": return <pre><code>{children}</code></pre>;
    case "hardBreak": return <br />;
    case "mention": return <PersonLink id={String(node.attrs?.id)} className="mention">@{String(node.attrs?.label)}</PersonLink>;
    case "text":
      return (node.marks ?? []).reduce<ReactNode>((inner, mark) => {
        if (mark.type === "bold") return <strong>{inner}</strong>;
        if (mark.type === "italic") return <em>{inner}</em>;
        if (mark.type === "strike") return <s>{inner}</s>;
        if (mark.type === "underline") return <u>{inner}</u>;
        if (mark.type === "code") return <code>{inner}</code>;
        const href = String(mark.attrs?.href ?? "");
        return SAFE_LINK.test(href) ? <a href={href} target="_blank" rel="noopener noreferrer nofollow">{inner}</a> : inner;
      }, node.text);
    default: return null;
  }
}
