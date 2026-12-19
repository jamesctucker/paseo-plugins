# DESIGN.md — Agent Board

The host supplies the theme (14 tokens); the plugin colors everything from `theme.colors`. No hardcoded hex in UI code.

## Color Tokens

- `surface0`: page background.
- `surface1`: card background, raised surfaces.
- `surface2`: in-hand/selected card background, secondary buttons.
- `foreground`: primary text, today's header tint.
- `foregroundMuted`: meta text, quiet labels, dates, counts.
- `border`: hairlines, card outlines, column rules.
- `accent`: interactive emphasis, today's underline, selected state.
- `accentForeground`: text on accent.
- `statusSuccess`: done checks, CI pass.
- `statusWarning`: changes requested, offline note.
- `statusDanger`: CI fail, stop/dismiss.

## Typography

- Card title: 13px (dense) / 14px, weight 500, foreground.
- Meta line: 10–12px, foregroundMuted, mono for tracker keys.
- Section label: 11px, weight 600, letterSpacing 0.4, foregroundMuted.
- Column header: 11px, weight 600, letterSpacing 0.3, today uses foreground.
- Chips: 10–11px, weight 600.

## Spacing Scale

- 4px: icon/text gaps inside a row, card padding (dense).
- 8px: card padding, chip padding, row gaps.
- 10–12px: column header padding, section padding.
- 14px: space between rail sections.
- 24px: empty-state padding.

## Components

- **CardRow**: border 1px, radius 8 (dense) / 10, surface1; in-hand = surface2 + accent border.
- **Column**: equal-width days, minimum 280px. Three fill a typical viewport, four when each can be at least 300px; horizontal navigation reveals the rest.
- **Header**: fixed height, bottom border 1px (today 2px accent), text bottom-aligned. No vertical day dividers; card spacing carries separation. Single chevrons move a day, double chevrons move a week, and Today returns to the leftmost position.
- **Side panel**: 280–340px docked on desktop, one shared surface for Backlog or Agents. Compact layouts overlay it as a drawer.
- **Desktop utility rail**: persistent 48px strip with labeled Backlog, Running, Needs you and Review buttons, count badges, official tracker brand SVGs themed with `currentColor`, and an Apps entry for integration selection.
- **Compact navigation** uses one header row with week arrows, Today or Week, and a menu for selection, weekly review and integrations. Seven tappable dates replace day arrows. Backlog, Running, Needs you and Review flank a 44px Add button in the bottom dock. On iOS and Android, Quick-add opens in a Paseo sheet using the host TextInput so the keyboard clears the field and both save buttons. On narrow web layouts, Quick-add replaces the dock inline. Full-width drawers keep the dock accessible.
- **Integrations screen**: a 240px added-source navigation column beside a searchable catalog on wide layouts. Catalog rows use surface1, hairline borders, 10px radius, official marks, and explicit Add or Added states; credential status stays separate. Added uses statusSuccess. Compact layouts use one column and 44px touch targets.
- **Review screen**: full page. A 300px queue column on surface0 plus a raised detail pane (surface1, border 1px, radius 10, padding 16) filling the rest. Queue rows carry a status dot, card title, mono key and up to three signal chips; the selected row is surface2 with an accent border. Compact layouts stack the queue and detail, with a Queue back control.
- **Signal strip**: one bordered row of four stat cells (value 13px weight 600 over an uppercase caption 10px letterSpacing 0.4 in foregroundMuted) separated by 1px dividers. On compact it becomes a two-by-two grid.
- **Outcome footer**: fixed bottom bar, top border 1px. Inspect is a ghost button, Continue is an input with Send, and Accept is the filled accent action at the right. On compact the input stacks above the action row.

## States

- The play button opens the editable Run form for available cards. The persistent grip starts a drag or picks up a card on tap. A floating title follows the pointer. An accent line marks the insertion point and an outline highlights a day chip or Backlog button.
- Selected: accent border + select circle filled.
- Done: struck-through, muted, in the day's foot.
- Empty: EmptyBoard replaces the grid; a cleared day shows a quiet note.
- Integrations loading: muted added-source placeholders preserve the layout; empty copy never appears before settings are ready.
- No integrations added: a quiet explanation points to the actionable catalog. Removal hides the channel and pauses tracker reads without deleting credentials or cards.
