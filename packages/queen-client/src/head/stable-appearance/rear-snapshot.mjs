// Copies only the already rendered rear, never the
// attenuated frontal mixture. The arithmetic remains in the fragment shader.
export function createRearSnapshot(gl, onStorage = () => {}, {linear = false} = {}) {
  const unit = gl.TEXTURE3;
  const texture = gl.createTexture();
  if (!texture) throw Error('Rear snapshot texture allocation failed');
  let width = 0, height = 0, disposed = false;
  function withBound(action, source = texture) {
    if (disposed) throw Error('Rear snapshot disposed');
    const active = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(unit);
    const previous = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.bindTexture(gl.TEXTURE_2D, source);
    try { return action(); }
    finally {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, previous);
      gl.activeTexture(active);
    }
  }
  function allocate(w, h) {
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 2048 || h > 2048) {
      throw Error('Invalid rear snapshot size');
    }
    if (width === w && height === h) return;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    width = w; height = h;
    onStorage(texture, w * h * 4);
  }
  try {
    withBound(() => {
      for (const [p, v] of [
        [gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ]) gl.texParameteri(gl.TEXTURE_2D, p, v);
      // Complete sampler even at rest; the active shader branch does not read it.
      allocate(1, 1);
    });
  } catch (error) {
    gl.deleteTexture(texture); disposed = true;
    throw error;
  }
  return {
    withBound,
    get bytes() { return disposed ? 0 : width * height * 4; },
    capture(w, h, target, {copy = false} = {}) {
      if (target?.samples > 1 && !copy) {
        // The next pass still draws into the multisample renderbuffer.
        // Its resolved texture can serve as the snapshot until the next resolve.
        const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
        try { target.resolve(); return target.texture; }
        finally { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead); }
      }
      withBound(() => {
        allocate(w, h);
        // Keep the draw target/depth/blend unchanged. Capture the default rear
        // pass and restore the caller's read-framebuffer and per-FBO read mode.
        const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
        if(target)target.read();else gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        const defaultReadBuffer = gl.getParameter(gl.READ_BUFFER);
        try {
          gl.readBuffer(target?gl.COLOR_ATTACHMENT0:gl.BACK);
          gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
        } finally {
          gl.readBuffer(defaultReadBuffer);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
        }
      });
      return texture;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      gl.deleteTexture(texture);
      onStorage(texture, 0);
    },
  };
}
