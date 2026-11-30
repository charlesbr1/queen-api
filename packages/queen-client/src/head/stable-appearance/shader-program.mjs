/** Submit a link without waiting on the driver, so unrelated links and CPU
 * preparation can start before the first status query. */
export function submitPortraitProgram(gl, vertexSource, fragmentSource, label = 'Portrait') {
  let program = gl.createProgram();
  const shaders = [];
  if (!program) throw Error(`${label} program allocation failed`);
  function deleteShaders() {
    for (const shader of shaders) gl.deleteShader(shader);
    shaders.length = 0;
  }
  function dispose() {
    if (program) gl.deleteProgram(program);
    program = null;
    deleteShaders();
  }
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
      const shader = gl.createShader(type);
      if (!shader) throw Error(`${label} shader allocation failed`);
      shaders.push(shader); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
  } catch (error) { dispose(); throw error; }
  return {
    async ready(signal) {
      const extension = gl.getExtension('KHR_parallel_shader_compile');
      if (!extension) return;
      while (program && !gl.isContextLost() && !gl.getProgramParameter(program, extension.COMPLETION_STATUS_KHR)) {
        signal?.throwIfAborted();
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      signal?.throwIfAborted();
    },
    take() {
      if (!program) throw Error(`${label} program has already been taken or disposed`);
      try {
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          const details = [gl.getProgramInfoLog(program), ...shaders.map(shader => gl.getShaderInfoLog(shader))].filter(Boolean).join('\n');
          throw Error(`${label} program link failed${details ? ': ' + details : ''}`);
        }
        const linked = program;
        program = null;
        deleteShaders();
        return linked;
      } catch (error) { dispose(); throw error; }
    },
    dispose,
  };
}

export function createPortraitProgram(gl, vertexSource, fragmentSource, label) {
  return submitPortraitProgram(gl, vertexSource, fragmentSource, label).take();
}

const programCaches = new WeakMap();

export function retainPortraitProgramCache(gl) {
  const cache = new Map();
  const resident = new Set();
  programCaches.set(gl, {cache, resident});
  return () => {
    programCaches.delete(gl);
    for (const entry of cache.values()) entry.dispose();
    cache.clear();
    resident.clear();
  };
}

export function releasePortraitProgram(gl, program) {
  if (!programCaches.get(gl)?.resident.has(program)) gl.deleteProgram(program);
}

/** Only renderers that bind their own uniforms opt in to sharing programs. */
export function submitSharedPortraitProgram(gl, vertex, fragment, label) {
  const shared = programCaches.get(gl);
  if (!shared) return submitPortraitProgram(gl, vertex, fragment, label);
  const key = vertex + '\0' + fragment;
  let entry = shared.cache.get(key);
  if (!entry) {
    const pending = submitPortraitProgram(gl, vertex, fragment, label);
    let program;
    entry = {
      ready: pending.ready,
      take() {
        if (program) return program;
        try {
          program = pending.take();
          shared.resident.add(program);
          return program;
        } catch (error) {
          if (shared.cache.get(key) === entry) shared.cache.delete(key);
          throw error;
        }
      },
      dispose() {
        pending.dispose();
        if (program) gl.deleteProgram(program);
      },
    };
    shared.cache.set(key, entry);
  }
  return {take: entry.take, ready: entry.ready, dispose() {}};
}
