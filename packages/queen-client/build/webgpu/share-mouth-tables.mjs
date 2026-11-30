import assert from 'node:assert/strict';

const number = '([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?)f';
const pair = new RegExp('vec2<f32>\\('+number+', '+number+'\\)', 'g');
const localTable = /^\s*var (indexable\w*): array<vec2<f32>, (\d+)>;\n/gm;

// The indices are local to each table. Keep the array bound when indexing the
// packed buffer, so robustness cannot read into the next table.
export function shareMouthTables(descriptors, variants = [4, 7]) {
  const tables = new Map();
  let byteLength = 0;
  const shaders = descriptors.map(({id, vertex, fragment, textures}) => {
    if (!variants.includes(id)) return {id, vertex, fragment};
    const declarations = [...fragment.matchAll(localTable)];
    assert.ok(declarations.length, 'Missing local mouth tables in variant '+id);
    fragment = fragment.replace(localTable, '\n');
    for (const [, name, length] of declarations) {
      const size = Number(length);
      const assignment = new RegExp('^\\s*'+name+' = array<vec2<f32>, '+length+'>\\(([^\\n]+)\\);\\n', 'gm');
      const matches = [...fragment.matchAll(assignment)];
      assert.equal(matches.length, 1, 'Expected one literal assignment to '+name);
      const literal = matches[0][1];
      const values = [...literal.matchAll(pair)];
      assert.equal(values.length, size, name);
      assert.equal(literal.replace(pair, '').replaceAll(', ', '').trim(), '', name);
      const bytes = Buffer.alloc(size * 8);
      for (const [i, [, x, y]] of values.entries()) {
        bytes.writeFloatLE(Number(x), i * 8);
        bytes.writeFloatLE(Number(y), i * 8 + 4);
      }
      const key = bytes.toString('hex');
      if (!tables.has(key)) {
        tables.set(key, {offset: byteLength / 8, bytes});
        byteLength += bytes.length;
      }
      const {offset} = tables.get(key);
      fragment = fragment.replace(assignment, '\n');
      fragment = fragment.replace(new RegExp('\\b'+name+'\\[([^\\]]+)\\]', 'g'),
        (_, index) => `mouthLookup[${offset}u + min(u32(${index}), ${size-1}u)]`);
      assert.doesNotMatch(fragment, new RegExp('\\b'+name+'\\b'), name);
    }
    const tableBinding = Math.max(...textures.map(t => t.binding + 1)) + 1;
    assert.ok(!fragment.includes('@binding('+tableBinding+')'));
    fragment += `\n@group(0) @binding(${tableBinding}) var<storage, read> mouthLookup: array<vec2<f32>>;\n`;
    return {id, vertex, fragment, tableBinding};
  });
  return {
    descriptors: shaders,
    tableBytes: Buffer.concat([...tables.values()].map(t=>t.bytes), byteLength).toString('base64'),
  };
}
