# Visual style

Zmail looks like a well-set technical document: near-white paper, ink text, one accent colour,
hairlines instead of boxes and shadows. The reference is the langgenius.ai home page; take its
principles, never its fonts, illustrations, logo, wording or code.

## Rules

1. **Hairlines divide, boxes do not.** Split areas with one 1px `border-border-main` line; join
   neighbouring cells so they share a line. No card inside a card, no gap plus border plus fill.
   Use `border-dashed` for rows inside a list or a secondary divider.
2. **Corners come from the theme.** Use `rounded-sm/md/lg/xl/2xl` only (0 in the default theme),
   never `rounded-[Npx]`. `rounded-full` is for avatars, status dots, switches and spinners, not
   for buttons, chips or panels.
3. **Selected is a solid block.** Segmented tabs and the primary navigation use
   `bg-block text-block-ink`. A selected list row is `bg-row-selected`. The accent (`text-brand`)
   marks links, unread and one live number, never large fills in the console.
4. **Small captions are mono.** Section names, column headings, counts, times and index numbers
   use `label-mono text-text-muted`. Body copy, names, subjects and buttons stay in the sans face.
5. **Type does the work.** Page titles are large, medium weight and tight (`tracking-[-0.03em]`);
   weight stays at 400 or 500 (600 only for unread mail).
6. **Say less.** Drop a hint that repeats its label; show a hint when it is needed (on error, on
   focus, when empty). One primary action per area. Rare actions go in a menu.
7. **Motion is short.** Colour changes under 200ms, no bounce, and `prefers-reduced-motion` holds.
8. **Floating layers only** (menus, popovers, dialogs) get a shadow.
9. **No raw colours.** Use tokens from `src/themes/`; no hex and no Tailwind palette colours
   (`bg-blue-50`). All six themes, light and dark, have to work.

Accessible names, keyboard behaviour, visible focus, 4.5:1 text and touch targets are never traded
for looks.

## Feel

Speed is part of the look. The tokens and utilities are in `src/themes/motion.css`; no animation
library is used, so none of this adds JavaScript to a route.

| Need | Use |
|---|---|
| A control that is pressed | `press` (down in 90ms, back on a spring) |
| Hover, selected, focus colours | `tint` (140ms, colour only) |
| Something that appears (row, strip, panel) | `enter-up`; content replacing a skeleton: `enter-fade` |
| Work in flight over existing content | `progress-line` on the container, not a spinner over it |
| Times, counts, sizes | `tnum` |
| Rows of a long list | `row-lazy` with `--row-size` set to the usual row height |
| A scroll area inside the page | `scroll-contained` |

- Answer within 100ms: change the screen first (optimistic update or cached copy), then ask the
  server; roll back with a toast if it fails. The inbox loads its first six rows ahead of the click.
- A refetch never replaces content with a skeleton; skeletons are for the first load only and have
  the final layout's size, so nothing shifts.
- Animate `opacity` and `transform` only. Nothing longer than 260ms, nothing bounces, and
  `prefers-reduced-motion` removes movement.
- Radix stays the primitive layer. Base UI and React Aria were compared (2026-12): neither changes
  what the user sees enough to pay for a migration. `@tanstack/react-virtual` is the choice if a
  list ever holds thousands of rows; at page sizes of 20 to 50, `row-lazy` is enough.

## Colour themes

`src/themes/palettes.css` holds six themes: `blueprint` (default), `paper`, `forest`, `plum`,
`graphite`, `classic`. `src/config/palettes.ts` lists them, `usePalette()` switches them, and the
picker is in Account → Preferences. To add one: a light and a dark block, the list entry, a name in
both locales. `pnpm lint` checks its contrast.
