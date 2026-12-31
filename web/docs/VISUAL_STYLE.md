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

## Colour themes

`src/themes/palettes.css` holds six themes: `blueprint` (default), `paper`, `forest`, `plum`,
`graphite`, `classic`. `src/config/palettes.ts` lists them, `usePalette()` switches them, and the
picker is in Account → Preferences. To add one: a light and a dark block, the list entry, a name in
both locales. `pnpm lint` checks its contrast.
