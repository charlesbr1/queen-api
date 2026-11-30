const tileSize = 16;
const storedSize = tileSize + 2;

/** Pack only occupied regions and their one-texel filtering borders. */
export function packSparseAngularHair(layers, chartWidth, [left, top, width, height]) {
 const mapWidth = Math.ceil(width / tileSize), mapHeight = Math.ceil(height / tileSize);
 const tiles = layers.map(pixels => {
  const occupied = [];
  for (let y = 0; y < mapHeight; y++) {
   for (let x = 0; x < mapWidth; x++) {
    const x0 = Math.max(0, x * tileSize - 1), x1 = Math.min(width, (x + 1) * tileSize + 1);
    const y0 = Math.max(0, y * tileSize - 1), y1 = Math.min(height, (y + 1) * tileSize + 1);
    let found = false;
    for (let row = y0; row < y1 && !found; row++) {
     const offset = ((top + row) * chartWidth + left) * 4 + 3;
     for (let col = x0; col < x1; col++) {
      if (pixels[offset + col * 4]) {
       found = true;
       break;
      }
     }
    }
    if (found) occupied.push([x, y]);
   }
  }
  return occupied;
 });
 const maxTiles = Math.max(1, ...tiles.map(layer => layer.length));
 const columns = Math.max(Math.ceil(mapWidth / storedSize), Math.ceil(Math.sqrt(maxTiles)));
 const packedWidth = columns * storedSize;
 const packedHeight = mapHeight + Math.ceil(maxTiles / columns) * storedSize;
 if (packedWidth * packedHeight >= width * height) return;
 const stride = packedWidth * packedHeight * 4;
 const pixels = new Uint8Array(stride * layers.length);
 for (const [layer, entries] of tiles.entries()) {
  const base = layer * stride;
  for (const [index, [x, y]] of entries.entries()) {
   const slot = index + 1, lookup = base + (y * packedWidth + x) * 4;
   pixels[lookup] = slot & 255;
   pixels[lookup + 1] = slot >> 8;
   const dx = index % columns * storedSize;
   const dy = mapHeight + Math.floor(index / columns) * storedSize;
   for (let row = 0; row < storedSize; row++) {
    const sy = Math.max(0, Math.min(height - 1, y * tileSize + row - 1));
    const from = ((top + sy) * chartWidth + left) * 4;
    const to = base + ((dy + row) * packedWidth + dx) * 4;
    for (let col = 0; col < storedSize; col++) {
     const sx = Math.max(0, Math.min(width - 1, x * tileSize + col - 1));
     const input = from + sx * 4, output = to + col * 4;
     pixels[output] = layers[layer][input];
     pixels[output + 1] = layers[layer][input + 1];
     pixels[output + 2] = layers[layer][input + 2];
     pixels[output + 3] = layers[layer][input + 3];
    }
   }
  }
 }
 return {width: packedWidth, height: packedHeight, pixels};
}

/** Use the regular chart when it is already smaller than the sparse atlas. */
export function sparseAngularHairShader(source) {
 const sample = /textureSample\(gpu_hairPhotos, samp_hairPhotos, (vec2<f32>\([^)]*\)), (i32\([^)]*\))\)/g;
 const rewritten = source.replace(sample, 'sampleAngularHair($1, $2, unnamed.u_hairRegion.zw)');
 if (rewritten === source) {
  if (source.includes('var gpu_hairPhotos:')) throw Error('Angular hair shader has no supported sampling site');
  return source;
 }
 return rewritten + `
fn sampleAngularHair(uv: vec2<f32>, layer: i32, size: vec2<f32>) -> vec4<f32> {
 let atlas = textureDimensions(gpu_hairPhotos);
 if (all(atlas == vec2<u32>(size))) {
  return textureSampleLevel(gpu_hairPhotos, samp_hairPhotos, uv, layer, 0.0);
 }
 let pixel = clamp(uv * size - vec2<f32>(0.5), vec2<f32>(0.0), size - vec2<f32>(1.0));
 let tile = vec2<i32>(pixel / ${tileSize}.0);
 let code = vec2<u32>(round(textureLoad(gpu_hairPhotos, tile, layer, 0).rg * 255.0));
 let slot = code.x + 256u * code.y;
 if (slot == 0u) { return vec4<f32>(0.0); }
 let index = slot - 1u;
 let columns = atlas.x / ${storedSize}u;
 let mapRows = (u32(size.y) + ${tileSize - 1}u) / ${tileSize}u;
 let cell = vec2<u32>(index % columns * ${storedSize}u, mapRows + index / columns * ${storedSize}u);
 let coords = vec2<f32>(cell) + pixel - vec2<f32>(tile) * ${tileSize}.0 + vec2<f32>(1.5);
 return textureSampleLevel(gpu_hairPhotos, samp_hairPhotos, coords / vec2<f32>(atlas), layer, 0.0);
}`;
}
