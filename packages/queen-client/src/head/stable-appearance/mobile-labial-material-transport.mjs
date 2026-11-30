/** Keep the closed material landmarks continuous until the first acquired open
 * observation. This transports lip texture only: the physical ribbon, teeth,
 * tongue and all aperture Y coordinates retain their measured positions. */
export function compileMobileLabialMaterialTransport(anchors) {
  const firstOpen = new Map();
  for (const anchor of anchors) {
    if (!Number.isSafeInteger(anchor.index) || anchor.index < 0 || firstOpen.has(anchor.index)) throw Error('Invalid labial material view');
    const openings = anchor.nodes.map(node => node.opening);
    if (!openings.every(x => Number.isFinite(x) && x >= 0 && x <= 1) || !openings.includes(0)) throw Error('Invalid native opening grid');
    const first = Math.min(...openings.filter(x => x > 0));
    if (!(first > 0 && first <= 1)) throw Error('Missing positive native observation');
    firstOpen.set(anchor.index, first);
  }
  return (live, physicalContact) => {
    // Exact identity is essential for closed contact and historical portraits.
    if (!physicalContact?.ribbon) return live;
    const {closedContour: closed, sourcePhases: phases, opticalWeights: weights} = physicalContact;
    if (live?.length !== 16 || closed?.length !== 16 || !phases || !weights ||
        !Array.from(live).every(Number.isFinite) || !Array.from(closed).every(Number.isFinite)) throw Error('Missing finite native transport contract');
    let total = 0, unresolved = 0;
    for (let view = 0; view < weights.length; view++) {
      const weight = weights[view];
      if (!Number.isFinite(weight) || weight < 0) throw Error('Invalid native optical weight');
      if (!weight) continue;
      const first = firstOpen.get(view), phase = phases[view];
      if (!first || !Number.isFinite(phase) || phase < 0 || phase > 1) throw Error('Missing acquired opening phase');
      total += weight;
      const t = Math.min(phase / first, 1);
      unresolved += weight * ((1-t)*(1-t)*(1+2*t));
    }
    if (!(total > 0) || !Number.isFinite(total)) throw Error('Invalid acquired optical mass');
    // C1 release reaches the acquired correspondence exactly, without retiming.
    if (unresolved === 0) return live;
    const blend = 1 - unresolved / total, left = live[0], right = live[8];
    if (!(right > left && closed[8] > closed[0])) throw Error('Invalid native commissure order');
    const target = Float32Array.from(live);
    for (const k of [1,2,3,5,6,7]) {
      const fraction = (closed[k*2] - closed[0]) / (closed[8] - closed[0]);
      if (!(fraction > 0 && fraction < 1)) throw Error('Invalid native inner landmark');
      const rest = left + (right-left) * fraction;
      target[k*2] = rest + blend * (live[k*2] - rest);
    }
    if (!target.every(Number.isFinite)) throw Error('Nonfinite transported landmarks');
    for (let k=1;k<5;k++) if (!(target[k*2] > target[(k-1)*2])) throw Error('Collapsed transported upper landmarks');
    for (let k=5;k<8;k++) if (!(target[k*2] < target[(k-1)*2])) throw Error('Collapsed transported lower landmarks');
    if (!(target[14] > target[0])) throw Error('Collapsed lower commissure');
    return target;
  };
}
