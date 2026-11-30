const assets = typeof __QUEEN_JEWEL_MATERIALS__ === 'undefined' ? {} : __QUEEN_JEWEL_MATERIALS__;
const tiles = new Map();
const patterns = new WeakMap();
const finishes = new WeakMap();
const rad = Math.PI / 180;

async function loadTile(asset, family) {
  const response = await fetch(new URL(asset.url, import.meta.url), {cache: 'force-cache'});
  if (!response.ok) throw new Error('Jewelry material unavailable');
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== asset.bytes) throw new Error('Jewelry material size mismatch');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') !== asset.sha256)
    throw new Error('Jewelry material digest mismatch');
  const bitmap = await createImageBitmap(new Blob([bytes], {type: 'image/webp'}));
  try {
    if (bitmap.width !== 128 || bitmap.height !== 128) throw new Error('Invalid jewelry material dimensions');
    const canvas = new OffscreenCanvas(128, 128);
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, 128, 128);
    const rgba = pixels.data;
    const luma = i => rgba[i] * 0.213 + rgba[i + 1] * 0.715 + rgba[i + 2] * 0.072;
    let sum = 0, squares = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      const light = luma(i);
      sum += light;
      squares += light * light;
    }
    const mean = sum / (128 * 128);
    const deviation = Math.sqrt(Math.max(1, squares / (128 * 128) - mean * mean));
    for (let i = 0; i < rgba.length; i += 4) {
      const detail = Math.max(-2.2, Math.min(2.2, (luma(i) - mean) / deviation));
      const value = 128 + detail * (family === 'velvet' ? 41 : 32);
      rgba[i] = rgba[i + 1] = rgba[i + 2] = value;
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas;
  } finally {
    bitmap.close();
  }
}

function texture(family, onReady) {
  const asset = assets[family];
  if (!asset) return undefined;
  let state = tiles.get(family);
  if (!state) {
    state = {tile: undefined, listeners: new Set()};
    tiles.set(family, state);
    const loading = state;
    loadTile(asset, family).then(tile => {
      loading.tile = tile;
      for (const redraw of loading.listeners) {
        try { redraw(); } catch (error) { console.warn('Unable to redraw jewelry material', error); }
      }
    }).catch(error => console.warn('Unable to load jewelry material', error))
      .finally(() => { loading.listeners = null; });
  }
  if (onReady && !state.tile) state.listeners?.add(onReady);
  return state.tile;
}

/** Photographic grain is separate from the lighting and used by every style. */
export function jewelSurface(item, pose, onReady) {
  let finish = finishes.get(item);
  if (!finish) {
    const colors = item.metal[1];
    const red = parseInt(colors.slice(1, 3), 16), green = parseInt(colors.slice(3, 5), 16);
    const blue = parseInt(colors.slice(5, 7), 16);
    const pearl = item.studShape?.includes('pearl') || item.pendantShape === 'pearl' || item.relief === 'baroque' ||
      item.bandFinish === 'pearl-torque' || ['nacre-fold', 'nacre-flower', 'pearl-pins'].includes(item.ornament);
    const velvet = item.design === 'velvet-garnet';
    const copper = /cuivre|bronze|argile|terre cuite/i.test(item.name) || red > green + 35 && green < blue + 28;
    const family = velvet ? 'velvet' : copper ? 'copper' : 'gold';
    const glass = ['amber-glass', 'smoky-quartz', 'onyx-fan'].includes(item.relief) ||
      ['amber-prongs', 'deco-slide', 'garnet-grip', 'lacquer-clasp'].includes(item.ornament);
    const satin = /brossé|argent mat|étain/i.test(item.name);
    finish = {family, roughness: glass ? .24 : pearl ? .51 : velvet ? .86 : copper || satin ? .57 : .34,
      grain: glass ? .10 : pearl ? .18 : velvet ? .66 : copper ? .49 : satin ? .42 : .30};
    finishes.set(item, finish);
  }
  const turn = (pose.yaw ?? 0) * rad, pitch = (pose.pitch ?? 0) * rad;
  return {...finish, tile: texture(finish.family, onReady),
    lightX: -.31 + Math.sin(turn) * .9, lightY: -.43 + Math.sin(pitch) * .85};
}

/** Apply material grain inside the active clip, leaving palette and shape intact. */
export function jewelGrain(ctx, surface, x, y, width, height) {
  if (!surface?.tile) return;
  let cached = patterns.get(ctx);
  if (!cached) {
    cached = new Map();
    patterns.set(ctx, cached);
  }
  let pattern = cached.get(surface.tile);
  if (!pattern) {
    pattern = ctx.createPattern(surface.tile, 'repeat');
    if (!pattern) return;
    cached.set(surface.tile, pattern);
  }
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha *= surface.grain;
  ctx.translate(x, y);
  const extent = surface.family === 'velvet' ? 19 : Math.min(48, Math.max(12, width, height));
  const scale = extent / 128;
  ctx.scale(scale, scale);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width / scale, height / scale);
  ctx.restore();
}
