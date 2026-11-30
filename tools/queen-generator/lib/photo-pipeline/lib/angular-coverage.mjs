/** Axial intersections of an ordered measured pose fan. Coordinates are degrees,
 * never prompt labels. The returned edge identifies the missing observation. */
export function angularCoverage(nodes, triangles, requested = {yaw: 16, pitch: 9}) {
  const supported = {}, deficits = [];
  for (const [axis, name] of ['yaw', 'pitch'].entries()) {
    if (!Number.isFinite(requested[name]) || requested[name] <= 0 || requested[name] > 24) throw Error('Invalid requested angular amplitude');
    const crossings = [];
    for (const triangle of triangles) {
      const [ia, ib] = triangle.slice(1), a = nodes[ia], b = nodes[ib], other = 1 - axis;
      if (!a?.every(Number.isFinite) || !b?.every(Number.isFinite)) throw Error('Finite measured native poses required');
      const delta = b[other] - a[other];
      if (Math.abs(delta) < 1e-12) continue;
      const t = -a[other] / delta;
      if (t >= 0 && t <= 1) crossings.push({value: a[axis] + t * (b[axis] - a[axis]), edge: [ia, ib]});
    }
    supported[name] = {};
    for (const [direction, sign] of [['negative', -1], ['positive', 1]]) {
      const candidates = crossings.filter(c => c.value * sign > 0).sort((a, b) => a.value * sign - b.value * sign);
      const nearest = candidates[0], available = nearest ? nearest.value * sign : 0;
      supported[name][direction] = available;
      if (available < requested[name]) deficits.push({axis: name, sign, requested: requested[name], available, edge: nearest?.edge ?? []});
    }
  }
  return {requested: {...requested}, supported, deficits, accepted: deficits.length === 0};
}
