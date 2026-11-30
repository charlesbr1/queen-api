/** Acquire phase endpoints before intermediate states so fresh retries have
 * the same measured neighbouring apertures as a cache requalification.
 * Material-critical roles keep their early place. Requests and per-role budgets
 * are untouched; a refused endpoint does not suppress independent acquisition.
 */
const MATERIAL_PRIORITY = [
  'grid-down-neutral-open', 'grid-left-neutral-open', 'grid-front-neutral-open',
  'mandible', 'grid-front-neutral-small', 'grid-up-neutral-open',
  'grid-right-neutral-open', 'floor-left', 'floor-right', 'floor-down',
];

export function scheduleObservationJobs(jobs) {
  const priority = job => {
    const early = MATERIAL_PRIORITY.indexOf(job.key);
    if (early !== -1) return early;
    return 100 + Number(job.kind === 'grid' && job.frame.expression.jawOpen === .5);
  };
  return [...jobs].sort((a,b) => priority(a)-priority(b));
}
