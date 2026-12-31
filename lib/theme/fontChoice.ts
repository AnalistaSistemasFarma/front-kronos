import { lastSavedFont } from './appearanceSave';

export interface FontChoiceSteps<T> {
  /** Loads the font and shows it. Rejects when it does not load; null when a later choice replaced it. */
  apply: (key: string) => Promise<T | null>;
  /** False when the server did not keep it. */
  save: (key: string) => Promise<boolean>;
  /** Font of the profile when nothing was saved from this page. */
  savedFont: string;
  /** The font is on the page: nothing left to load. */
  onShown: () => void;
  onFailure: (step: 'load' | 'save') => void;
}

/** Outside the component: a save can end after the person left the section and came back. */
let turn = 0;
/** Turn whose font is on the page. */
let shown = 0;
/** The latest choice has not loaded yet. */
let loading = false;
/** The font on the page was refused by the server, and the choice that was loading decides what follows. */
let refused = false;

/**
 * Shows a font, then saves it. The page never ends with a font that was not saved: when nothing
 * later takes its place, the last saved one comes back. A replaced choice reports nothing.
 */
export async function chooseFont<T>(key: string, steps: FontChoiceSteps<T>): Promise<void> {
  const mine = ++turn;
  loading = true;

  const fail = async (step: 'load' | 'save', restore: boolean) => {
    const latest = turn;
    refused = false;
    if (restore) await steps.apply(lastSavedFont() ?? steps.savedFont).catch(() => null);
    if (latest === turn) steps.onFailure(step);
  };

  try {
    if (!(await steps.apply(key)) || mine !== turn) return;
  } catch {
    if (mine !== turn) return;
    loading = false;
    return fail('load', refused);
  }
  loading = false;
  refused = false;
  shown = mine;
  steps.onShown();

  if ((await steps.save(key)) || shown !== mine) return;
  if (loading) refused = true;
  else await fail('save', true);
}
