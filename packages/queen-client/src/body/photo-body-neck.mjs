const portraitSize = 768;
const seamY = 640;
const rows = [642, 676];
const columns = [319, 384, 449];
const anchors = rows.map(y => columns.map(x => [x / portraitSize, y / portraitSize]));

export function samplePhotoNeck(project) {
  return anchors.map(row => row.map(project));
}

/** Fit a local affine displacement in the body chart, whose top edge is at the seam.
 * @param {[number, number, number, number, number, number]} [result]
 */
export function fitPhotoNeck(rest, current, chartSize = portraitSize, result = [0, 0, 0, 0, 0, 0]) {
  for (let axis = 0; axis < 2; axis++) {
    const a = current[0][0][axis] - rest[0][0][axis];
    const b = current[0][1][axis] - rest[0][1][axis];
    const c = current[0][2][axis] - rest[0][2][axis];
    const d = current[1][0][axis] - rest[1][0][axis];
    const e = current[1][1][axis] - rest[1][1][axis];
    const f = current[1][2][axis] - rest[1][2][axis];
    const top = (a + b + c) / 3;
    const down = ((d + e + f) / 3 - top) * portraitSize / (rows[1] - rows[0]);
    result[axis] = top * chartSize - (rows[0] - seamY) * chartSize / portraitSize * down;
    result[axis + 2] = (c - a + f - d) * portraitSize / (2 * (columns[2] - columns[0]));
    result[axis + 4] = down;
  }
  return result;
}
