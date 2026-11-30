import {expressionRequests} from '../photo-pipeline/lib/expression-stages.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';
/** Consumer contract, not subject-specific tuning. The runtime encoder uses
 * frontal blink only; five jaw endpoints supply native mouth calibration. */
export function portraitNativeRuntime(runtime){
 requireThat(['native-local-features-v1','portrait-v1-features'].includes(runtime.recipe.expressionComposition),'CONFIG','Portrait generation requires native local features');
 const all=expressionRequests(runtime.recipe);
 const expressionTracks=all.filter(r=>r.channel==='jawOpen'||r.anchor===0);
 const recipe={...runtime.recipe,expressionComposition:'portrait-v1-features',expressionTracks};
 expressionRequests(recipe);
 // Explicit cache imports must target the selected contract; never silently
 // relabel receipts from a different native job or discard requested caches.
 requireThat(!runtime.expressionCache?.some(r=>!expressionTracks.some(t=>t.id===r.id)),'CONFIG','Expression cache contains observations unused by the V1 portrait contract');
 return {...runtime,recipe};
}
