"use client";
import { useQueryClient } from "@tanstack/react-query";
import type { MeResponse, OrganizationResponse, Permission } from "@persend/shared";
import { Alert, Avatar, Button, Dialog, Input, Loading, Menu, MenuItem, MenuLabel, MenuSeparator, type Presence, Select } from "@persend/ui";
import { Bell, Bookmark, Building2, Check, ChevronsUpDown, CreditCard, Files, Clock, FileText, Home, KanbanSquare, Megaphone, Menu as MenuIcon, Plus, Search, Settings, Users, Video, UsersRound, Workflow, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, useContext, useState } from "react";
import { create } from "zustand";
import { api, errorMessage, ApiError } from "../lib/api";
import { useLiveConnection } from "../lib/live";
import { savedTheme, setTheme, type Theme, THEMES } from "../lib/theme";
import { useMeetings } from "../lib/meetings";
import { useNotifications } from "../lib/workplace";
import { useAction, useDepartments, useOrganization } from "../lib/queries";
import { SidebarConversations } from "./chat/sidebar-conversations";
import { SessionGate } from "./session-gate";
import { TwoFactorCard } from "./two-factor";

export const useShell = create<{ drawer: boolean; setDrawer: (open: boolean) => void }>((set) => ({
  drawer: false,
  setDrawer: (drawer) => set({ drawer }),
}));

interface Workspace { me: MeResponse; org: OrganizationResponse; can: (p: Permission) => boolean }
const Context = createContext<Workspace | null>(null);
export function useWorkspace() {
  const value = useContext(Context);
  if (!value) throw new Error("useWorkspace must be used inside a workspace");
  return value;
}

export const PRESENCE: Record<string, { presence: Presence; label: string }> = {
  AVAILABLE: { presence: "available", label: "Available" },
  BUSY: { presence: "busy", label: "Busy" },
  DND: { presence: "dnd", label: "Do not disturb" },
  AWAY: { presence: "away", label: "Away" },
};

function WorkspaceSwitcher({ me, org }: { me: MeResponse; org: OrganizationResponse }) {
  return (
    <Menu align="start" trigger={
      <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary">
        <Avatar name={org.name} src={org.hasLogo ? `/api/v1/organizations/${org.id}/logo?v=${org.updatedAt}` : undefined} className="size-8" />
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{org.name}</span>
        <ChevronsUpDown className="size-4 text-muted" />
      </button>
    }>
      <MenuLabel>Workspaces</MenuLabel>
      {me.organizations.map((o) => (
        <MenuItem key={o.id} asChild>
          <Link href={`/w/${o.slug}`}><span className="flex-1 truncate">{o.name}</span>{o.id === org.id && <Check className="size-4" />}</Link>
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem asChild><Link href="/onboarding"><Plus className="size-4" />Create or join a workspace</Link></MenuItem>
    </Menu>
  );
}

function UserMenu({ me, slug, memberId }: { me: MeResponse; slug: string; memberId: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [emoji, setEmoji] = useState("");
  const [clearAfter, setClearAfter] = useState("");
  const [appearance, setAppearance] = useState(false);
  const [theme, choose] = useState<Theme>("system");
  const setStatus = useAction(
    (v: { status: string | null; customText: string | null; emoji?: string | null; clearAfterMinutes?: number }) => api("/me/status", { method: "PUT", body: v }),
    [["me"], ["org"]],
  );
  const { user } = me;
  const state = user.status ? PRESENCE[user.status] : undefined;
  return (
    <>
      <Menu side="top" align="start" trigger={
        <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary">
          <Avatar name={user.fullName} presence={state?.presence} src={user.hasAvatar ? `/api/v1/me/avatar?v=${user.updatedAt}` : undefined} className="size-8" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{user.fullName}</span>
            <span className="block truncate text-xs text-muted">{user.statusEmoji && `${user.statusEmoji} `}{user.customText ?? state?.label ?? "Set a status"}</span>
          </span>
        </button>
      }>
        <MenuLabel>{user.email}</MenuLabel>
        {Object.entries(PRESENCE).map(([key, p]) => (
          <MenuItem key={key} onSelect={() => setStatus.mutate({ status: key, customText: user.customText, emoji: user.statusEmoji })}>
            <span className="flex-1">{p.label}</span>{user.status === key && <Check className="size-4" />}
          </MenuItem>
        ))}
        <MenuItem onSelect={() => { setText(user.customText ?? ""); setEmoji(user.statusEmoji ?? ""); setClearAfter(""); setEditing(true); }}>Set a status message…</MenuItem>
        <MenuItem onSelect={() => setStatus.mutate({ status: null, customText: null })}>Clear status</MenuItem>
        <MenuItem onSelect={() => { choose(savedTheme()); setAppearance(true); }}>Appearance…</MenuItem>
        <MenuSeparator />
        <MenuItem asChild><Link href={`/w/${slug}/people/${memberId}`}>View profile</Link></MenuItem>
        <MenuItem asChild><Link href={`/w/${slug}/account`}>Account settings</Link></MenuItem>
        {user.isPlatformAdmin && <MenuItem asChild><Link href="/admin">Platform administration</Link></MenuItem>}
        <MenuItem onSelect={async () => { await api("/auth/logout", { method: "POST" }); client.clear(); router.replace("/login"); }}>Sign out</MenuItem>
      </Menu>
      <Dialog open={editing} title="Status message" onClose={() => setEditing(false)}>
        <form className="flex flex-col gap-3" onSubmit={(e) => {
          e.preventDefault();
          setStatus.mutate({ status: user.status, customText: text.trim() || null, emoji: emoji.trim() || null, ...(clearAfter && { clearAfterMinutes: Number(clearAfter) }) });
          setEditing(false);
        }}>
          <div className="flex gap-2">
            <div className="w-24"><Input label="Emoji" maxLength={16} placeholder="🎧" value={emoji} onChange={(e) => setEmoji(e.target.value)} /></div>
            <div className="flex-1"><Input label="What's happening?" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} /></div>
          </div>
          <Select label="Clear after" value={clearAfter} onChange={(e) => setClearAfter(e.target.value)}>
            <option value="">Don't clear</option>
            <option value="30">30 minutes</option>
            <option value="60">1 hour</option>
            <option value="240">4 hours</option>
            <option value="1440">1 day</option>
            <option value="10080">1 week</option>
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </Dialog>
      <Dialog open={appearance} title="Appearance" onClose={() => setAppearance(false)}>
        <Select label="Theme on this device" value={theme} onChange={(e) => { const next = e.target.value as Theme; choose(next); setTheme(next); }}>
          {THEMES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </Select>
      </Dialog>
    </>
  );
}

function NavLink({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  const close = useShell((s) => s.setDrawer);
  return (
    <Link href={href} onClick={() => close(false)} aria-current={active ? "page" : undefined}
      className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-[14px] ${active ? "bg-primary/12 font-medium text-primary" : "text-muted hover:bg-surface hover:text-text"}`}>
      {children}
    </Link>
  );
}

function Sidebar() {
  const { me, org, can } = useWorkspace();
  const path = usePathname();
  const base = `/w/${org.slug}`;
  const departments = useDepartments(org.id, can("member.view"));
  const unread = useNotifications(org.id).data?.unread ?? 0;
  const meetings = useMeetings(org.id).data?.available;
  const link = (page: string) => ({ href: `${base}/${page}`, active: path === `${base}/${page}` });
  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <WorkspaceSwitcher me={me} org={org} />
      <nav aria-label="Workspace" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <NavLink href={base} active={path === base}><Home className="size-4" />Home</NavLink>
        <NavLink {...link("search")}><Search className="size-4" />Search</NavLink>
        <NavLink {...link("activity")}>
          <Bell className="size-4" />Activity
          {unread > 0 && <span aria-label={`${unread} unread`} className="ml-auto rounded-full bg-primary px-1.5 text-xs text-white">{unread > 99 ? "99+" : unread}</span>}
        </NavLink>
        <NavLink href={`${base}/projects`} active={path.startsWith(`${base}/projects`)}><KanbanSquare className="size-4" />Projects</NavLink>
        {meetings && <NavLink href={`${base}/meetings`} active={path.startsWith(`${base}/meetings`)}><Video className="size-4" />Meetings</NavLink>}
        <NavLink {...link("announcements")}><Megaphone className="size-4" />Announcements</NavLink>
        <NavLink {...link("files")}><Files className="size-4" />Files</NavLink>
        <NavLink {...link("saved")}><Bookmark className="size-4" />Saved</NavLink>
        <NavLink {...link("later")}><Clock className="size-4" />Later</NavLink>
        <NavLink href={`${base}/docs`} active={path.startsWith(`${base}/docs`)}><FileText className="size-4" />Documents</NavLink>
        <NavLink {...link("workflows")}><Workflow className="size-4" />Workflows</NavLink>
        {can("member.view") && <NavLink {...link("teams")}><UsersRound className="size-4" />Teams</NavLink>}
        {can("member.view") && <NavLink href={`${base}/people`} active={path === `${base}/people`}><Users className="size-4" />People</NavLink>}
        {can("billing.manage") && <NavLink {...link("billing")}><CreditCard className="size-4" />Billing</NavLink>}
        <NavLink href={`${base}/settings`} active={path === `${base}/settings`}><Settings className="size-4" />Workspace settings</NavLink>
        <SidebarConversations />
        {Boolean(departments.data?.length) && (
          <>
            <p className="mt-4 px-2 pb-1 text-xs font-medium text-muted">Departments</p>
            {departments.data!.map((d) => (
              <NavLink key={d.id} href={`${base}/people?department=${d.id}`} active={false}><Building2 className="size-4" />{d.name}</NavLink>
            ))}
          </>
        )}
      </nav>
      <UserMenu me={me} slug={org.slug} memberId={org.membership.memberId} />
    </div>
  );
}

/** Page frame: title bar, scrolling content and an optional contextual panel. */
export function Page({ title, icon, flush, actions, panel, children }: { title: ReactNode; icon?: ReactNode; flush?: boolean; actions?: ReactNode; panel?: { title: string; onClose: () => void; content: ReactNode }; children: ReactNode }) {
  const open = useShell((s) => s.setDrawer);
  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-13 shrink-0 items-center gap-2 border-b border-border bg-surface px-4">
          <Button variant="ghost" size="sm" className="md:hidden" aria-label="Open navigation" onClick={() => open(true)}><MenuIcon className="size-5" /></Button>
          {icon}
          <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{title}</h1>
          {actions}
        </header>
        <main className={flush ? "flex min-h-0 flex-1 flex-col" : "min-h-0 flex-1 overflow-y-auto p-4 md:p-6"}>{children}</main>
      </div>
      {panel && (
        <aside aria-label={panel.title} onKeyDown={(e) => e.key === "Escape" && panel.onClose()}
          className="fixed inset-y-0 right-0 z-30 flex w-[min(360px,100vw)] flex-col border-l border-border bg-surface shadow-xl xl:static xl:shadow-none">
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-border px-4">
            <h2 className="text-[15px] font-semibold">{panel.title}</h2>
            <Button variant="ghost" size="sm" aria-label="Close panel" autoFocus onClick={panel.onClose}><X className="size-4" /></Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{panel.content}</div>
        </aside>
      )}
    </div>
  );
}

function Live({ orgId, memberId }: { orgId: string; memberId: string }) {
  useLiveConnection(orgId, memberId);
  return null;
}

function Loaded({ me, slug, children }: { me: MeResponse; slug: string; children: ReactNode }) {
  const summary = me.organizations.find((o) => o.slug === slug);
  const org = useOrganization(summary?.id);
  const { drawer, setDrawer } = useShell();

  if (!summary) {
    return (
      <div className="mx-auto flex max-w-sm flex-col gap-3 p-10">
        <Alert>This workspace doesn't exist or you no longer have access.</Alert>
        <Link className="text-[13px] text-secondary" href={me.organizations[0] ? `/w/${me.organizations[0].slug}` : "/onboarding"}>Go to your workspaces</Link>
      </div>
    );
  }
  if (org.isError) {
    const code = org.error instanceof ApiError ? org.error.code : "";
    // The account page is inside the workspace, so what unblocks it has to be offered here.
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 p-8">
        <Alert>{errorMessage(org.error)}</Alert>
        {code === "TWO_FACTOR_REQUIRED_BY_ORGANIZATION" && <TwoFactorCard />}
        {code === "SSO_REQUIRED" && <Link className="text-secondary" href={`/login?email=${encodeURIComponent(me.user.email)}`}>Go to single sign-on</Link>}
      </div>
    );
  }
  if (!org.data) return <Loading label="Opening workspace…" />;
  const permissions = new Set(org.data.membership.permissions);

  return (
    <Context value={{ me, org: org.data, can: (p) => permissions.has(p) }}>
      <Live orgId={org.data.id} memberId={org.data.membership.memberId} />
      <div className="flex h-dvh overflow-hidden">
        <div className="hidden w-66 shrink-0 border-r border-border bg-sidebar md:block"><Sidebar /></div>
        {drawer && (
          <div className="fixed inset-0 z-40 md:hidden" onKeyDown={(e) => e.key === "Escape" && setDrawer(false)}>
            <button className="absolute inset-0 bg-black/40" aria-label="Close navigation" onClick={() => setDrawer(false)} />
            <div className="relative h-full w-72 max-w-[85vw] bg-sidebar shadow-xl"><Sidebar /></div>
          </div>
        )}
        {children}
      </div>
    </Context>
  );
}

export function WorkspaceShell({ slug, children }: { slug: string; children: ReactNode }) {
  return <SessionGate>{(me) => <Loaded me={me} slug={slug}>{children}</Loaded>}</SessionGate>;
}
