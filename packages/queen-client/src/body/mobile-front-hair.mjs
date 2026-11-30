// Keep the plate sampled by the portrait in its original chart. The mobile
// presentation can also use the part of each posed lock beyond that chart.
export function publishMobileFrontHair(gl, locks, plate, size, dirty, allocate, release, paint) {
  const [chartWidth, chartHeight] = size;
  const [chartLeft, top, width] = plate.rect;
  const chartRight = chartLeft + width;
  let left = chartLeft, right = chartRight, bottom = chartHeight;
  let sourceLeft = Infinity, sourceRight = -Infinity;
  for (const {rect, ribbon} of locks) {
    left = Math.min(left, Math.floor(ribbon.left));
    right = Math.max(right, Math.ceil(ribbon.right));
    bottom = Math.max(bottom, rect[1] + rect[3] + 32);
    sourceLeft = Math.min(sourceLeft, rect[0]);
    sourceRight = Math.max(sourceRight, rect[0] + rect[2]);
  }
  const previous = plate.extended;
  if (previous || left < chartLeft || right > chartRight || bottom > chartHeight) {
    const previousLeft = previous?.rect[0] ?? chartLeft;
    const previousRight = previous ? previousLeft + previous.rect[2] : chartRight;
    if (!previous || left < previousLeft || right > previousRight) {
      // Reserve room for the next pose without reallocating at each turn.
      left = left < previousLeft ? left - 24 : previousLeft;
      right = right > previousRight ? right + 24 : previousRight;
      const rect = [left, top, right - left, bottom - top];
      gl.activeTexture(gl.TEXTURE6);
      const premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
      try { plate.extended = {rect, texture: allocate({rect, pixels: null})}; }
      finally {
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
        // The shared body shader still binds this sampler while painting locks.
        gl.bindTexture(gl.TEXTURE_2D, plate.texture);
      }
      if (previous) release(previous.texture, previous.rect);
    }
    if (previous !== plate.extended || dirty) paint(plate.extended, bottom, true);
  }
  if (dirty) plate.revision = (plate.revision ?? 0) + 1;
  // Keep a feather where the source photograph itself ends at the chart edge.
  gl.setMobileFrontHair(plate.extended ?? plate, size, sourceLeft === 0, sourceRight === chartWidth, plate.revision);
}

export function mobileFrontHairRibbon(ribbon, left) {
  const {positions, uv, indices} = ribbon;
  const local = ribbon.mobilePlate ??= {positions: new Float32Array(positions.length), uv, indices};
  for (let i = 0; i < positions.length; i += 2) {
    local.positions[i] = positions[i] - left;
    local.positions[i + 1] = positions[i + 1];
  }
  return local;
}
