import {hairOrnamentNames, ornamentNames} from './jewel-ornaments.mjs';
export {bindJewelHaircut} from './jewel-haircut.mjs';

const MAX_PACK_BYTES = 64 * 1024;
const idPattern = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const colorPattern = /^#[0-9a-f]{6}$/i;
const digestPattern = /^[a-f0-9]{64}$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const digest = value => typeof value === 'string' && digestPattern.test(value);
const palette = colors => Array.isArray(colors) && colors.length === 3 &&
  colors.every(color => typeof color === 'string' && colorPattern.test(color));
const designs = {
  'velvet-garnet': item => item.shape === 'necklace' && item.chain === 'band' && palette(item.inset),
  'copper-plates': item => item.shape === 'necklace' && item.chain === 'flat' && item.pendantShape === 'none',
  'gold-palm': item => item.shape === 'drop',
  'champagne-drape': item => item.shape === 'necklace' && item.chain === 'strands' && item.pendantShape === 'none',
  'cobalt-lariat': item => item.shape === 'necklace' && item.drape === 'v' && palette(item.inset) && item.pendant?.[1] >= 28,
};
const bandFinishes = {
  'gold-rope': item => item.shape === 'necklace' && item.chain === 'band' && item.pendantShape === 'none',
  'pearl-torque': item => item.shape === 'necklace' && item.chain === 'torque' && palette(item.inset),
};
const accessoryForms = {
  hair: hairOrnamentNames,
  brooch: new Set(['needle', 'copper-comet', 'nacre-fold']),
};

function bounded(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function readPolygon(values, x = 0, y = 0) {
  if (!Array.isArray(values) || values.length < 6 || values.length > 64 ||
      values.length % 2 || !values.every(Number.isInteger)) {
    throw new RangeError('Invalid .jewel contour');
  }
  const points = [];
  for (let i = 0; i < values.length; i += 2) points.push([x + values[i], y + values[i + 1]]);
  return points;
}

function readEars(rows, reference) {
  if (!Array.isArray(rows) || rows.length !== 2) throw new RangeError('Invalid .jewel ear pair');
  return rows.map((row, side) => {
    if (row === null) return null;
    if (!Array.isArray(row) || ![4, 5].includes(row.length) || !row.slice(0, 3).every(Number.isInteger)) {
      throw new RangeError('Invalid .jewel ear');
    }
    const original = reference?.[side];
    const [dx, dy, da, silhouette, foreground] = row;
    const x = dx + (original?.lobe[0] ?? 0);
    const y = dy + (original?.lobe[1] ?? 0);
    return {
      lobe: [x, y], angle: da + (original?.angle ?? 0),
      silhouette: readPolygon(silhouette, x, y),
      ...(foreground === undefined ? {} : {foreground: readPolygon(foreground, x, y)})
    };
  });
}

function readMounts(raw) {
  if (!record(raw) || (raw.hair !== undefined && !record(raw.hair))) {
    throw new RangeError('Invalid .jewel portrait placement');
  }
  const reference = readEars(raw.ears);
  const hairSha256 = new Map();
  const hairPartSha256 = new Map();
  const neckForeground = {};
  const neckBareForeground = {};
  const hair = Object.entries(raw.hair ?? {});
  if (hair.length > 31) throw new RangeError('Too many .jewel hair placements');
  const ears = Object.fromEntries([['native', reference], ...hair.map(([id, entry]) => {
    if (!idPattern.test(id) || !record(entry) ||
        (id === 'native' ? entry.sha256 !== undefined || entry.partSha256 !== undefined :
          !(digest(entry.sha256) || digest(entry.partSha256))) ||
        (entry.sha256 !== undefined && !digest(entry.sha256)) ||
        (entry.partSha256 !== undefined && !digest(entry.partSha256))) {
      throw new RangeError('Invalid .jewel hair binding');
    }
    if (entry.sha256 !== undefined) hairSha256.set(id, entry.sha256);
    if (entry.partSha256 !== undefined) hairPartSha256.set(id, entry.partSha256);
    for (const [contours, foreground] of [[entry.neckForeground, neckForeground], [entry.neckBareForeground, neckBareForeground]]) {
      if (contours === undefined) continue;
      if (!Array.isArray(contours) || contours.length > 4)
        throw new RangeError('Invalid .jewel haircut necklace masks');
      foreground[id] = contours.map(values => readPolygon(values));
    }
    let pair = entry.ears === undefined ? reference : readEars(entry.ears, reference);
    if (entry.earCheek !== undefined) {
      if (!Array.isArray(entry.earCheek) || entry.earCheek.length !== 2)
        throw new RangeError('Invalid .jewel cheek mask pair');
      pair = pair.map((ear, index) => {
        const mask = entry.earCheek[index];
        if (mask === null) return ear;
        if (!ear) throw new RangeError('Missing .jewel ear for cheek mask');
        return {...ear, cheek: readPolygon(mask, ...ear.lobe)};
      });
    }
    if (entry.earStrands !== undefined) {
      if (!Array.isArray(entry.earStrands) || entry.earStrands.length !== 2)
        throw new RangeError('Invalid .jewel earring strand pair');
      pair = pair.map((ear, index) => {
        const strands = entry.earStrands[index];
        if (strands === null) return ear;
        if (!ear?.foreground || !Array.isArray(strands) || strands.length < 1 || strands.length > 4)
          throw new RangeError('Invalid .jewel earring strands');
        return {...ear, strands: strands.map(values => readPolygon(values))};
      });
    }
    if (entry.earFarSideFade !== undefined) {
      if (!Array.isArray(entry.earFarSideFade) || entry.earFarSideFade.length !== 2)
        throw new RangeError('Invalid .jewel earring visibility pair');
      pair = pair.map((ear, index) => {
        const farSideFade = entry.earFarSideFade[index];
        if (farSideFade === null) return ear;
        if (!ear) throw new RangeError('Missing .jewel ear for visibility range');
        return {...ear, farSideFade};
      });
    }
    return [id, pair];
  })]);
  const {baseSha256, bodySha256} = raw;
  const mounts = {baseSha256, bodySha256, ears, hairSha256, hairPartSha256};
  if (raw.neck !== undefined) {
    if (!Array.isArray(raw.neck) || raw.neck.length < 5 || raw.neck.length > 7 ||
        (raw.neck.length >= 6 && (!Array.isArray(raw.neck[5]) || raw.neck[5].length > 4))) {
      throw new RangeError('Invalid .jewel neck');
    }
    const [lx, ly, rx, ry, depth, contours, rearInset] = raw.neck;
    if (contours?.length && !Object.hasOwn(neckForeground, 'native'))
      neckForeground.native = contours.map(values => readPolygon(values));
    mounts.neck = {sides: [[lx, ly], [rx, ry]], depth,
      ...(Object.keys(neckForeground).length ? {foreground: neckForeground} : {}),
      ...(Object.keys(neckBareForeground).length ? {bareForeground: neckBareForeground} : {}),
      ...(rearInset === undefined ? {} : {rearInset}),
      ...(raw.neckGarments === undefined ? {} : {garments: raw.neckGarments}),
    };
  } else if (Object.keys(neckForeground).length || Object.keys(neckBareForeground).length || raw.neckGarments !== undefined) {
    throw new RangeError('Missing .jewel neck placement');
  }
  return validateJewelMounts(mounts, [768, 1024]);
}

/** Shared jewelry designs and per-portrait placements. Dimensions are in
 * reference portrait pixels, except for chain drop relative to neck width. */
export function decodePortraitJewels(bytes) {
  if (!ArrayBuffer.isView(bytes) && !(bytes instanceof ArrayBuffer)) {
    throw new TypeError('Expected .jewel bytes');
  }
  if (bytes.byteLength > MAX_PACK_BYTES) throw new RangeError('.jewel file too large');
  const pack = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  if (pack?.schema !== 'queen.appearance.jewels' || pack.version !== 3 ||
      !Array.isArray(pack.items) || pack.items.length < 1) {
    throw new RangeError('Unsupported .jewel catalogue');
  }
  const items = new Map();
  for (const item of pack.items) {
    if (!item || typeof item.id !== 'string' || !idPattern.test(item.id) || items.has(item.id) ||
        typeof item.name !== 'string' || !item.name.trim() || item.name.length > 120 ||
        !palette(item.metal)) {
      throw new RangeError('Invalid .jewel item');
    }
    const round = bounded(item.diameter, 2, 48);
    const pendant = Array.isArray(item.pendant) && item.pendant.length === 2 &&
      item.pendant.every(size => bounded(size, 2, 48));
    const ornament = ornamentNames.has(item.ornament);
    if (item.ornament !== undefined && (!ornament || !pendant || item.shape === 'hoop' ||
        item.studShape !== undefined || item.pendantShape !== undefined ||
        (item.inset !== undefined && !palette(item.inset)) ||
        (item.accent !== undefined && (typeof item.accent !== 'string' || !colorPattern.test(item.accent))))) {
      throw new RangeError('Invalid .jewel ornament');
    }
    if (item.relief !== undefined && (!ornament || !ornamentNames.has(item.relief)))
      throw new RangeError('Invalid .jewel relief');
    const stud = item.studShape === undefined || ['oval', 'pearl', 'dome'].includes(item.studShape) ||
      (item.studShape === 'set-pearl' && palette(item.inset)) ||
      (item.studShape === 'cobalt-rect' && typeof item.accent === 'string' && colorPattern.test(item.accent));
    const validShape = item.shape === 'stud' && round && stud ||
      item.shape === 'hoop' && round && bounded(item.thickness, 1, item.diameter / 3) &&
      (item.height === undefined || bounded(item.height, 2, 48)) &&
      (item.turn === undefined || bounded(item.turn, 0, 55)) &&
      (item.taper === undefined || bounded(item.taper, 0, 0.8)) &&
      (item.profile === undefined || ['angular', 'teardrop'].includes(item.profile)) ||
      item.shape === 'drop' && pendant && bounded(item.hang, 1, 16) &&
      (ornament || ['coin', 'dish', 'link', 'pair'].includes(item.pendantShape)) ||
      item.shape === 'necklace' && bounded(item.drop, 0.1, 0.8) &&
      bounded(item.thickness, 0.6, item.chain === 'band' ? 15 : 6) &&
      (item.pendantShape === 'none' ? item.pendant === undefined : pendant) &&
      (item.pendantShape === undefined || ['oval', 'ring', 'pearl', 'none'].includes(item.pendantShape)) &&
      (item.chain === undefined || ['torque', 'flat', 'links', 'cord', 'band', 'strands', 'beaded'].includes(item.chain)) &&
      (item.drape === undefined || item.drape === 'v') &&
      (item.offset === undefined || bounded(item.offset, -0.5, 0.5)) &&
      (item.chain !== 'beaded' || item.inset === undefined || palette(item.inset)) &&
      (item.chain !== 'torque' || item.pendantShape === 'none');
    if (!validShape) throw new RangeError('Invalid .jewel dimensions');
    if (item.design !== undefined && (typeof item.design !== 'string' ||
        !Object.hasOwn(designs, item.design) || !designs[item.design](item) ||
        (item.accent !== undefined && (typeof item.accent !== 'string' || !colorPattern.test(item.accent))) ||
        (['velvet-garnet', 'cobalt-lariat'].includes(item.design) && !pendant))) {
      throw new RangeError('Invalid .jewel design');
    }
    if (item.bandFinish !== undefined && (typeof item.bandFinish !== 'string' || !Object.hasOwn(bandFinishes, item.bandFinish) ||
        !bandFinishes[item.bandFinish](item))) throw new RangeError('Invalid .jewel band finish');
    items.set(item.id, item);
  }
  if (!record(pack.mounts)) throw new RangeError('Invalid .jewel portrait placements');
  const placements = Object.entries(pack.mounts);
  if (placements.length < 1 || placements.length > 32) throw new RangeError('Invalid .jewel placement count');
  const mounts = new Map(placements.map(([queen, placement]) => {
    if (!idPattern.test(queen)) throw new RangeError('Invalid .jewel portrait id');
    return [queen, readMounts(placement)];
  }));
  const signatures = pack.signatureNecklaces;
  if (!record(signatures) ||
      !Object.entries(signatures).every(([queen, id]) => mounts.has(queen) && items.get(id)?.shape === 'necklace')) {
    throw new RangeError('Invalid .jewel signature necklace');
  }
  const owners = pack.owners ?? {};
  if (!record(owners) || !Object.entries(owners).every(([id, name]) =>
    idPattern.test(id) && typeof name === 'string' && name.trim() && name.length <= 80)) {
    throw new RangeError('Invalid .jewel owners');
  }
  const accessories = new Map();
  const rows = pack.accessories === undefined ? [] : pack.accessories;
  if (!Array.isArray(rows) || rows.length > 32) throw new RangeError('Invalid .jewel accessories');
  for (const item of rows) {
    const placements = mounts.get(item?.owner);
    if (!record(item) || typeof item.id !== 'string' || !idPattern.test(item.id) ||
        items.has(item.id) || accessories.has(item.id) || !placements ||
        typeof item.name !== 'string' || !item.name.trim() || item.name.length > 120 ||
        typeof item.slot !== 'string' || !Object.hasOwn(accessoryForms, item.slot) || !accessoryForms[item.slot].has(item.ornament) ||
        !Array.isArray(item.size) || item.size.length !== 2 || !item.size.every(size => bounded(size, 4, 62)) ||
        !palette(item.metal) || (item.accent !== undefined &&
          (typeof item.accent !== 'string' || !colorPattern.test(item.accent))) || !record(item.anchors)) {
      throw new RangeError('Invalid .jewel accessory');
    }
    const hair = item.slot === 'hair';
    if (item.hairLayer !== undefined && (!hair || !['front', 'rear'].includes(item.hairLayer)))
      throw new RangeError('Invalid .jewel accessory hair layer');
    const anchors = Object.entries(item.anchors);
    if (!anchors.length || anchors.length > (hair ? 31 : 2) ||
        !anchors.every(([id, point]) =>
          (hair ? Object.hasOwn(placements.ears, id) : ['shirt', 'pullover'].includes(id)) &&
          Array.isArray(point) && point.length === 3 && bounded(point[0], 50, 718) &&
          bounded(point[1], hair ? 50 : 770, hair ? 655 : 965) && bounded(point[2], -180, 180))) {
      throw new RangeError('Invalid .jewel accessory anchor');
    }
    accessories.set(item.id, item);
  }
  return {items, accessories, mounts, owners: new Map(Object.entries(owners)),
    signatureNecklaces: new Map(Object.entries(signatures))};
}

export function validateJewelMounts(mounts, [width, height]) {
  const point = (value, minY, maxY) => Array.isArray(value) && value.length === 2 &&
    bounded(value[0], 0, width - 1) && bounded(value[1], minY, maxY);
  const polygon = value => Array.isArray(value) && value.length >= 3 &&
    value.length <= 32 && value.every(p => point(p, 0, 767));
  if (!record(mounts) || !digest(mounts.baseSha256) ||
      (mounts.bodySha256 !== undefined && !digest(mounts.bodySha256)) ||
      !record(mounts.ears) || !Object.hasOwn(mounts.ears, 'native') ||
      Object.keys(mounts.ears).length > 32) {
    throw new RangeError('Invalid .queen jewel mounts');
  }
  for (const [hair, ears] of Object.entries(mounts.ears)) {
    if (!idPattern.test(hair) || !Array.isArray(ears) || ears.length !== 2) {
      throw new RangeError('Invalid .queen earring mounts');
    }
    for (const ear of ears) {
      if (ear === null) continue;
      if (!record(ear) || !point(ear.lobe, 0, 755) || !bounded(ear.angle, -75, 75) ||
          !polygon(ear.silhouette) || (ear.foreground !== undefined && !polygon(ear.foreground)) ||
          (ear.cheek !== undefined && !polygon(ear.cheek)) ||
          (ear.farSideFade !== undefined && (ear.angle === 0 || !Array.isArray(ear.farSideFade) ||
            ear.farSideFade.length !== 2 || !ear.farSideFade.every(degrees => bounded(degrees, 0, 75)) ||
            ear.farSideFade[0] >= ear.farSideFade[1])) ||
          (ear.strands !== undefined && (!ear.foreground || !Array.isArray(ear.strands) ||
            ear.strands.length < 1 || ear.strands.length > 4 || !ear.strands.every(polygon)))) {
        throw new RangeError('Invalid .queen ear or hair mask');
      }
    }
  }
  if (mounts.neck !== undefined) {
    const sides = mounts.neck?.sides;
    if (!Array.isArray(sides) || sides.length !== 2 ||
        !sides.every(p => point(p, 0, height - 1)) || sides[0][0] >= sides[1][0] ||
        !bounded(mounts.neck.depth, 5, 130) ||
        (mounts.neck.rearInset !== undefined && !bounded(mounts.neck.rearInset, 0, 4))) {
      throw new RangeError('Invalid .queen necklace mounts');
    }
    for (const foreground of [mounts.neck.foreground, mounts.neck.bareForeground]) {
      if (foreground !== undefined && (!record(foreground) ||
          !Object.entries(foreground).every(([hair, polygons]) => Object.hasOwn(mounts.ears, hair) &&
            Array.isArray(polygons) && polygons.length <= 4 && polygons.every(polygon)))) {
        throw new RangeError('Invalid .jewel necklace hair masks');
      }
    }
    const garments = mounts.neck.garments;
    if (garments !== undefined && (!record(garments) ||
        !Object.entries(garments).every(([id, fit]) => idPattern.test(id) && Array.isArray(fit) &&
          fit.length === 4 && fit.every(value => bounded(value, -48, 48))))) {
      throw new RangeError('Invalid .jewel necklace garment fits');
    }
  }
  return mounts;
}
