/** Photo-space calibration for each exposed side of the upper neck. */
export function validateNeckSkinContact(sides) {
  const bounds = [[-48, 48], [16, 100], [20, 100], [0, 48], [0, 45]];
  if (!sides || typeof sides !== 'object' || Array.isArray(sides))
    throw new RangeError('Invalid neck skin contact');
  const entries = Object.entries(sides);
  if (!entries.length || entries.some(([side, values]) =>
    (side !== 'left' && side !== 'right') || !Array.isArray(values) ||
    (values.length !== 4 && values.length !== 5) ||
    bounds.slice(0, values.length).some(([min, max], i) =>
      !Number.isFinite(values[i]) || values[i] < min || values[i] > max)))
    throw new RangeError('Invalid neck skin contact');
  return sides;
}
