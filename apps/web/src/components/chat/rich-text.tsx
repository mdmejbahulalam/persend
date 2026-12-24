"use client";
import { type RichNode, SAFE_LINK } from "@persend/shared";
import { type ReactNode, useContext } from "react";
import { useEmojis, useTeams } from "../../lib/collaboration";
import { PersonLink } from "../person-link";
import { useWorkspace } from "../workspace";
import { Emoji } from "./emoji";

/** Plain words, with the workspace's own emoji drawn in. */
function Words({ text }: { text: string }) {
  const { org } = useWorkspace();
  const known = useEmojis(org.id).data;
  if (!known?.length || !text.includes(":")) return text;
  return text.split(/(:[a-z0-9_-]{2,32}:)/).map((part, i) =>
    known.some((e) => `:${e.name}:` === part) ? <Emoji key={i} value={part} /> : part);
}

function Mention({ id, label }: { id: string; label: string }) {
  const { org, can } = useWorkspace();
  const team = useTeams(org.id, can("member.view")).data?.some((t) => t.id === id);
  // Teams, @channel and @here have no profile to open.
  if (team || id === "channel" || id === "here") return <span className="mention">@{label}</span>;
  return <PersonLink id={id} className="mention">@{label}</PersonLink>;
}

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
    case "codeBlock": return <pre><code>{node.content?.map((c) => c.text).join("")}</code></pre>;
    case "hardBreak": return <br />;
    case "mention": return <Mention id={String(node.attrs?.id)} label={String(node.attrs?.label)} />;
    case "text":
      return (node.marks ?? []).reduce<ReactNode>((inner, mark) => {
        if (mark.type === "bold") return <strong>{inner}</strong>;
        if (mark.type === "italic") return <em>{inner}</em>;
        if (mark.type === "strike") return <s>{inner}</s>;
        if (mark.type === "underline") return <u>{inner}</u>;
        if (mark.type === "code") return <code>{inner}</code>;
        const href = String(mark.attrs?.href ?? "");
        return SAFE_LINK.test(href) ? <a href={href} target="_blank" rel="noopener noreferrer nofollow">{inner}</a> : inner;
      }, <Words text={node.text ?? ""} />);
    default: return null;
  }
}
