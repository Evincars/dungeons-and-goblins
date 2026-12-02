import { text } from '../core/texts';
import type { TextId } from '../core/texts';
import type { LevelTheme } from '../level/Theme';

/** How the load screen and the save dialog name a save's kind of dungeon. */
const THEME_NAMES = {
  catacomb: 'save.theme.catacomb', castle: 'save.theme.castle', castle2: 'save.theme.castle2', mines: 'save.theme.mines',
} as const satisfies Record<LevelTheme, TextId>;

export function themeName(theme: LevelTheme): string {
  return text(THEME_NAMES[theme]);
}

/** When a save was made, short, in the player's own way of writing dates. */
export function savedWhen(savedAt: number): string {
  return new Date(savedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
}
