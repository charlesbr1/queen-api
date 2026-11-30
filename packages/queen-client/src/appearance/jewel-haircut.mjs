/** Resolve a split haircut's calibration against the actual .hair asset. */
export function bindJewelHaircut(mount, cut) {
  const expected = mount?.hairPartSha256?.get(cut.id) ?? mount?.hairSha256?.get(cut.id);
  if (expected && (expected === cut.hair.sha256 || expected === cut.jewelHairSourceSha256))
    return {...cut, jewelHair: cut.id};
  const haircut = {...cut};
  delete haircut.jewelHair;
  return haircut;
}
