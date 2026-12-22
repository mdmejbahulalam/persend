# Design System

Calm, dense, professional. Source of truth: `packages/ui/src/tokens.css`.

## Colour
| Token | Light | Dark | Use |
|---|---|---|---|
| background | #F8FAFC | #111318 | App canvas |
| surface | #FFFFFF | #20242D | Cards, panels, menus |
| sidebar | #F1F3F9 | #171A21 | Navigation |
| text | #172033 | #F3F4F6 | Body |
| muted | #5B6678 | #A1A1AA | Metadata |
| border | #E5E7EB | #2E3440 | Dividers |
| primary | #4F46E5 | #818CF8 | Actions, selection |
| secondary | #2563EB | #60A5FA | Links |
| accent | #22D3EE | #22D3EE | Highlights only, never text on light |
| success | #15803D | #4ADE80 | |
| warning | #F59E0B | #FBBF24 | Fills and icons; text uses `--warning-text` |
| danger | #DC2626 | #F87171 | |

Changes from the brief, for WCAG AA: muted text #718096 → #5B6678 (the original is under 4.5:1 on the
background); success #16A34A → #15803D for text. A unit test checks text contrast in both themes.

## Type (Inter, system fallback)
| Style | Size / line | Weight |
|---|---|---|
| Page title | 20/28 | 600 |
| Section title | 15/22 | 600 |
| Message | 15/22 | 400 |
| Label | 13/18 | 500 |
| Metadata, helper | 12/16 | 400 |

## Space, shape, motion
4 px grid. Radius 6 (controls), 8 (cards), 12 (modals). Shadows only on floating layers.
Transitions 120–180 ms; respect `prefers-reduced-motion`. Visible 2 px focus ring everywhere.

## Layout
Sidebar 264 px · content fluid (min 420) · context panel 360 px, collapsible.
≥1200 px three panels; 768–1199 px context panel overlays; <768 px sidebar and panel are drawers.

## Components
Built: Button, Input, Avatar with presence. Added as screens need them (shadcn/ui pattern, owned in
`packages/ui`): Dialog, Dropdown, Tooltip, Tabs, Toast, Command palette, Composer, MessageRow.
Every data view has loading, empty, error and success states.
