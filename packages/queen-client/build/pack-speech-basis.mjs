const firstExponent = -9;
const prefixes = 'abcdefghijklmnopqr';

function packVectors(vectors) {
  let zeros = 0;
  let packed = '';
  for (const value of vectors.flat()) {
    if (Object.is(value, 0)) {
      zeros++;
      continue;
    }
    if (zeros) {
      packed += 'z' + zeros;
      zeros = 0;
    }
    const [, sign, first, rest = '', exponent] = /^(-?)(\d)(?:\.(\d+))?e([+-]?\d+)$/.exec(value.toExponential()) ?? [];
    const prefix = prefixes[2 * (Number(exponent) - firstExponent) + Number(sign === '-')];
    if (!prefix || Object.is(value, -0)) throw new Error('Unsupported canonical speech coefficient');
    packed += prefix + first + rest;
  }
  return zeros ? packed + 'z' + zeros : packed;
}

export function packSpeechBasis(source) {
  const literal = /^export const SPEECH_BASIS = (\{.*\});?$/m.exec(source)?.[1];
  if (!literal) throw new Error('Expected canonical speech basis data');
  const {sites, terms, ...metadata} = JSON.parse(literal);
  const firstRim = sites.findIndex(site => site.kind !== 'landmark');
  if (firstRim < 0 || sites.slice(0, firstRim).some((site, i) => site.id !== i || Object.keys(site).length !== 2) ||
      sites.slice(firstRim).some(site => site.kind !== 'rim' || Object.keys(site).length !== 5))
    throw new Error('Unexpected canonical speech sites');
  const rim = sites.slice(firstRim).map(({id, previous, next, distanceIOD}) => [id, previous, next, distanceIOD]);
  const packed = terms.map(term => {
    const {description, powers, vectors} = term;
    if (Object.keys(term).length !== 3 || vectors.length !== sites.length || vectors.some(pair => pair.length !== 2))
      throw new Error('Unexpected canonical speech term');
    return [description, powers, packVectors(vectors)];
  });
  // A prefix carries sign and decimal exponent. Number parses the shortest
  // round-trip significand directly, without a rounded multiply or division.
  return `
    function decodeVectors(packed) {
      const values = [];
      for (const [, prefix, digits] of packed.matchAll(/([a-rz])([0-9]+)/g)) {
        if (prefix === 'z') {
          for (let i = 0, count = Number(digits); i < count; i++) values.push(0);
        } else {
          const code = prefix.charCodeAt(0) - 97;
          values.push(Number((code % 2 ? '-' : '') + digits + 'e' +
            (${firstExponent} + (code >> 1) + 1 - digits.length)));
        }
      }
      const vectors = [];
      for (let i = 0; i < values.length; i += 2) vectors.push([values[i], values[i + 1]]);
      return vectors;
    }
    const basis = ${JSON.stringify(metadata)};
    basis.sites = Array.from({length: ${firstRim}}, (_, id) => ({kind: 'landmark', id}));
    for (const [id, previous, next, distanceIOD] of ${JSON.stringify(rim)})
      basis.sites.push({kind: 'rim', id, previous, next, distanceIOD});
    basis.terms = ${JSON.stringify(packed)}.map(([description, powers, packed]) =>
      ({description, powers, vectors: decodeVectors(packed)}));
    export {basis as SPEECH_BASIS};
  `;
}
