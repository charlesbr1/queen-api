// Binary generated from build/premultiply-rgba.rs. Compile in parallel with
// image loading so the first decode can use JavaScript if SIMD is unavailable.
let simd, scratch;
if (typeof WebAssembly === 'object') {
  try {
    const binary = Uint8Array.from(atob('AGFzbQEAAAABBgFgAn9/AAMCAQAFAwEAAAYQA38BQQALfwBBAAt/AEEACwcxBAZtZW1vcnkCAAlyZ2JhX3NpbWQAAApfX2RhdGFfZW5kAwELX19oZWFwX2Jhc2UDAgqrAQGoAQEEewNAAkAgAUEPSw0ADwsgACAA/QAAACICIAL9DAMDAwMHBwcHCwsLCw8PDw/9DiIDIAL9ngH9DIAAgACAAIAAgACAAIAAgAAiBP2OASIFQQj9jQEgBf2OAUEI/Y0BIAMgAv2fASAE/Y4BIgJBCP2NASAC/Y4BQQj9jQH9Zv0MAAAA/wAAAP8AAAD/AAAA//1S/QsAACABQXBqIQEgAEEQaiEADAALCw=='), value => value.charCodeAt(0));
    WebAssembly.instantiate(binary).then(({instance}) => { simd = instance.exports; }).catch(() => {});
  } catch {}
}

export function premultiplyRgba(pixels) {
  let start = 0;
  if (simd && pixels.length >= 128 * 1024) {
    try {
      const {memory, rgba_simd, __heap_base} = simd;
      const offset = __heap_base.value;
      if (!scratch) {
        // Reuse a single Wasm page, independent of texture size.
        memory.grow(1);
        scratch = new Uint8Array(memory.buffer, offset);
      }
      const length = pixels.length - pixels.length % 16;
      while (start < length) {
        const end = Math.min(length, start + scratch.length);
        const chunk = pixels.subarray(start, end);
        scratch.set(chunk);
        rgba_simd(offset, chunk.length);
        chunk.set(scratch.subarray(0, chunk.length));
        start = end;
      }
    } catch {
      simd = scratch = undefined;
    }
  }
  // Finish any trailing pixels or tiles that the SIMD path did not process.
  for (let i = start; i < pixels.length; i += 4) {
    const a = pixels[i + 3];
    if (a === 255) continue;
    if (a === 0) {
      pixels[i] = pixels[i+1] = pixels[i+2] = 0;
      continue;
    }
    // Exact rounded division by 255 for a product of two bytes.
    pixels[i] = (pixels[i] * a + 128) * 257 >>> 16;
    pixels[i+1] = (pixels[i+1] * a + 128) * 257 >>> 16;
    pixels[i+2] = (pixels[i+2] * a + 128) * 257 >>> 16;
  }
}
