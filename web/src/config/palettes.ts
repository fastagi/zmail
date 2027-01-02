/** Colour themes offered in Preferences. Their tokens live in src/themes/palettes.css. */
export const PALETTES = ['blueprint', 'paper', 'forest', 'plum', 'graphite', 'classic'] as const;

export type Palette = (typeof PALETTES)[number];

export const DEFAULT_PALETTE: Palette = 'blueprint';

/** The localStorage key holding the choice, next to next-themes' `theme`. */
export const PALETTE_STORAGE_KEY = 'palette';

/** Puts the saved theme on <html> while the page is still parsing. */
export const PALETTE_INIT_SCRIPT = `try{var p=localStorage.getItem(${JSON.stringify(PALETTE_STORAGE_KEY)});if(${JSON.stringify(PALETTES)}.indexOf(p)>=0)document.documentElement.dataset.palette=p}catch(e){}`;

export function resolvePalette(value: string | null | undefined): Palette {
  return PALETTES.find(palette => palette === value) ?? DEFAULT_PALETTE;
}
