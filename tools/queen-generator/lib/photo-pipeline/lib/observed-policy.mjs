import {requireThat} from './errors.mjs';

/** Public generation follows the visually selected native-photo path. */
export function requireObservedPhotoRecipe(runtime) {
  requireThat(runtime?.recipe?.flux?.inputMode === 'original-photo-only' &&
    runtime.recipe.observedBank !== undefined,
  'CONFIG', 'Public generation requires original-photo FLUX observations and an explicit observed bank');
}
