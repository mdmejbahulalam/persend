"use client";
import { useQuery } from "@tanstack/react-query";
import type { MemberResponse } from "@persend/shared";
import { Check, Circle } from "lucide-react";
import Link from "next/link";
import { Page, useWorkspace } from "../../../../components/workspace";
import { api } from "../../../../lib/api";
import { useDepartments } from "../../../../lib/queries";

export default function WorkspaceHome() {
  const { me, org, can } = useWorkspace();
  const members = useQuery({
    queryKey: ["org", org.id, "members", "home"], enabled: can("member.view"),
    queryFn: () => api<{ data: MemberResponse[] }>(`/organizations/${org.id}/members?limit=2`),
  });
  const departments = useDepartments(org.id, can("member.view"));
  const base = `/w/${org.slug}`;
  const tasks = [
    { show: true, done: me.user.hasAvatar, label: "Add your profile photo", href: `${base}/account` },
    { show: can("organization.update"), done: org.hasLogo, label: "Upload your organization logo", href: `${base}/settings` },
    { show: can("department.manage"), done: Boolean(departments.data?.length), label: "Create departments", href: `${base}/settings?tab=departments` },
    { show: can("member.invite"), done: (members.data?.data.length ?? 0) > 1, label: "Invite your colleagues", href: `${base}/settings?tab=invitations` },
  ].filter((t) => t.show);

  return (
    <Page title="Home">
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <div>
          <h2 className="text-xl font-semibold">Welcome, {me.user.fullName.split(" ")[0]}</h2>
          <p className="text-[13px] text-muted">{org.description ?? `This is the ${org.name} workspace.`}</p>
        </div>
        <section className="rounded-xl border border-border bg-surface p-4">
          <h3 className="mb-2 text-[15px] font-semibold">Set up · {tasks.filter((t) => t.done).length} of {tasks.length} done</h3>
          <ul className="flex flex-col">
            {tasks.map((t) => (
              <li key={t.label}>
                <Link href={t.href} className="flex items-center gap-2 rounded-md px-2 py-2 text-[14px] hover:bg-sidebar">
                  {t.done ? <Check className="size-4 text-success" aria-label="Done" /> : <Circle className="size-4 text-muted" aria-label="To do" />}
                  <span className={t.done ? "text-muted line-through" : ""}>{t.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Page>
  );
}
