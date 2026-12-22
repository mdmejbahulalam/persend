"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { useWorkspace } from "./workspace";

/** A person's name or picture, leading to their profile. */
export function PersonLink({ id, className = "hover:underline", decorative, children }: {
  id: string; className?: string;
  /** For a picture beside a linked name: not a second stop for keyboards and screen readers. */
  decorative?: boolean; children: ReactNode;
}) {
  const { org } = useWorkspace();
  return (
    <Link href={`/w/${org.slug}/people/${id}`} className={className} {...(decorative && { tabIndex: -1, "aria-hidden": true })}>
      {children}
    </Link>
  );
}
