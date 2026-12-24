"use client";
import { Loading } from "@persend/ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { CustomEmoji } from "../../../../../components/collaboration-settings";
import { DepartmentsEditor, InviteForm } from "../../../../../components/forms";
import { Card, General, Members, PendingList, Roles } from "../../../../../components/settings-tabs";
import { IntegrationsTab, SecurityTab } from "../../../../../components/security-settings";
import { Page, useWorkspace } from "../../../../../components/workspace";

function Settings() {
  const { org, can } = useWorkspace();
  const tabs = [
    { key: "general", label: "General", show: true },
    { key: "members", label: "Members", show: can("member.update") || can("member.remove") },
    { key: "invitations", label: "Invitations", show: can("member.invite") },
    { key: "roles", label: "Roles", show: can("role.manage") },
    { key: "departments", label: "Departments", show: can("department.manage") },
    { key: "emoji", label: "Emoji", show: can("channel.create") },
    { key: "security", label: "Security and data", show: can("security.manage") || can("organization.export") },
    { key: "integrations", label: "Integrations", show: can("integration.manage") },
  ].filter((t) => t.show);
  const requested = useSearchParams().get("tab");
  const tab = tabs.find((t) => t.key === requested)?.key ?? "general";

  return (
    <Page title="Workspace settings">
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto border-b border-border">
          {tabs.map((t) => (
            <Link key={t.key} href={`/w/${org.slug}/settings?tab=${t.key}`} aria-current={t.key === tab ? "page" : undefined}
              className={`border-b-2 px-3 py-2 text-[13px] font-medium ${t.key === tab ? "border-primary text-primary" : "border-transparent text-muted hover:text-text"}`}>
              {t.label}
            </Link>
          ))}
        </nav>
        {tab === "general" && <General />}
        {tab === "members" && <Members />}
        {tab === "invitations" && <><Card title="Invite people"><InviteForm orgId={org.id} /></Card><PendingList /></>}
        {tab === "roles" && <Roles />}
        {tab === "departments" && <Card title="Departments"><DepartmentsEditor orgId={org.id} /></Card>}
        {tab === "emoji" && <CustomEmoji />}
        {tab === "security" && <SecurityTab />}
        {tab === "integrations" && <IntegrationsTab />}
      </div>
    </Page>
  );
}

export default function Route() {
  return <Suspense fallback={<Loading />}><Settings /></Suspense>;
}
