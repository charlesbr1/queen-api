import {requireThat} from './errors.mjs';
const HOUR = 60 * 60 * 1000;
function bounded(value, fallback, maximum, label) {
  const selected = value === undefined ? fallback : value;
  requireThat(Number.isSafeInteger(selected) && selected > 0 && selected <= maximum,
    'CONFIG', `${label} must be an explicit positive integer no greater than ${maximum} ms`);
  return selected;
}
/** Wall-clock limits are separate from quality gates and retry counts. Defaults
 * stay unchanged; zero explicitly removes the aggregate oral deadline only.
 * Per-invocation deadlines and finite retry counts remain independent. */
export function oralObservationBudget(recipe = {}) {
  if(recipe.oralObservationTimeoutMs===0)return {schema:'queen.oral-execution-budget.v1',timeoutMs:0};
  return {schema:'queen.oral-execution-budget.v1',
    timeoutMs:bounded(recipe.oralObservationTimeoutMs, 6 * HOUR, 24 * HOUR, 'Oral timeout')};
}
export function reviewTimeoutMilliseconds(value) {
  if (value !== undefined) requireThat(typeof value === 'string' && /^[0-9]+$/.test(value),
    'CONFIG', 'Review timeout must be decimal milliseconds');
  return bounded(value === undefined ? undefined : Number(value), 8 * HOUR, 48 * HOUR, 'Review timeout');
}
