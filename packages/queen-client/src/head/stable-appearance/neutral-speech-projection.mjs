import {createSurfaceProjector} from './surface-projection.mjs';

function matches(slot, pose, opening) {
  if (slot.opening !== opening || slot.pose.length !== pose.length) return false;
  for (let i=0;i<pose.length;i++) if (slot.pose[i] !== pose[i]) return false;
  return true;
}

/** The rest projection alternates between the frontal mandibular frame and the
 * posed oral frame. Keep their targets independent of the mutable work surface.
 * Four slots also retain the sealed and uncompressed variants of each frame. */
export function createNeutralSpeechProjector(surface, geometry, vertices) {
  const slots = [];
  return (point, pose, opening, selection) => {
    // Coordinates are finite numeric controls. Retain values, not the mutable
    // caller array; equality also preserves the former +0/-0 key equivalence.
    let index = slots.length - 1;
    if (index < 0 || !matches(slots[index], pose, opening)) {
      for (index=0;index<slots.length;index++) if (matches(slots[index], pose, opening)) break;
      if (index === slots.length) index = -1;
    }
    if (index < 0) {
      // A failed update must not publish a key or overwrite a retained target.
      surface.update(...pose, {opening, width: 0, protrusion: 0, jaw: 0});
      const slot = slots.length === 4 ? slots.shift() : (() => {
        const target = new Float32Array(surface.target.length);
        return {target, project: createSurfaceProjector({...geometry, target}, vertices)};
      })();
      slot.target.set(surface.target);
      slot.pose = Array.from(pose);
      slot.opening = opening;
      slots.push(slot);
      index = slots.length - 1;
    }
    const slot = slots[index];
    if (index !== slots.length - 1) {
      slots.splice(index, 1);
      slots.push(slot);
    }
    return slot.project(point, selection);
  };
}
