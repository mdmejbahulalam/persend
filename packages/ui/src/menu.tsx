"use client";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";

export function Menu({ trigger, children, ...content }: { trigger: ReactNode; children: ReactNode } & Pick<ComponentProps<typeof Dropdown.Content>, "side" | "align">) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>{trigger}</Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content sideOffset={4} className="z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-56 overflow-y-auto rounded-lg border border-border bg-surface p-1 text-[13px] text-text shadow-lg" {...content}>
          {children}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function MenuItem({ className, ...props }: ComponentProps<typeof Dropdown.Item>) {
  return <Dropdown.Item className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-highlighted:bg-sidebar", className)} {...props} />;
}

export const MenuLabel = (props: ComponentProps<typeof Dropdown.Label>) => <Dropdown.Label className="px-2 py-1 text-xs text-muted" {...props} />;
export const MenuSeparator = () => <Dropdown.Separator className="my-1 h-px bg-border" />;
