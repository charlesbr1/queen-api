import {createPortraitTarget} from './portrait-target.mjs';
import {createRearSnapshot} from './rear-snapshot.mjs';
import {retainPortraitProgramCache} from './shader-program.mjs';

const stages = new WeakMap(), mouthObservers = new WeakMap();

export function observeMouthProgram(gl, vertex, fragment, opaque) {
  if (typeof __QUEEN_WEBGPU_ONLY__ === 'undefined' || !__QUEEN_WEBGPU_ONLY__) {
    mouthObservers.get(gl)?.(vertex, fragment, opaque);
  }
}

export function portraitStage(canvas) {
  return stages.get(canvas);
}

export function portraitGL(canvas, attributes) {
  const stage = portraitStage(canvas);
  if (stage) return stage.gl;
  return standalonePortraitContext(canvas, attributes);
}

function standalonePortraitContext(canvas, attributes) {
  if (typeof __QUEEN_WEBGPU_ONLY__ !== 'undefined' && __QUEEN_WEBGPU_ONLY__) {
    throw new Error('A WebGPU portrait stage is required');
  }
  return canvas.getContext('webgl2', attributes);
}

/** The DOM canvases keep their sizing, layering and input semantics. */
export function createSharedPortraitStage({onMouthProgram, renderer, signal} = {}) {
  signal?.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 768;
  const attributes = {alpha: true, premultipliedAlpha: true, antialias: true};
  const gl = renderer ? renderer.createContext(canvas, attributes) : standalonePortraitContext(canvas, attributes);
  if (!gl) throw new Error('Portrait renderer unavailable');
  if ((typeof __QUEEN_WEBGPU_ONLY__ === 'undefined' || !__QUEEN_WEBGPU_ONLY__) && onMouthProgram) {
    mouthObservers.set(gl, onMouthProgram);
  }
  const disposePrograms = retainPortraitProgramCache(gl);
  const views = new Map(), targets = new Map();
  let rear, disposed = false;
  function releaseTargets() {
    for (const target of targets.values()) target.dispose();
    targets.clear();
    rear?.dispose();
    rear = undefined;
  }

  if (typeof __QUEEN_WEBGPU_ONLY__ === 'undefined' || !__QUEEN_WEBGPU_ONLY__) {
    canvas.addEventListener('webglcontextlost', () => {
      for (const view of views.keys()) view.dispatchEvent(new Event('webglcontextlost'));
    });
  }

  const stage = {
    gl,
    cropMaterials: renderer?.cropMaterials === true,
    attach(view) {
      if (disposed) throw new Error('Shared portrait stage disposed');
      if (stages.get(view) === stage) return;
      if (stages.has(view)) throw new Error('Portrait view already attached');
      const presentation = (typeof __QUEEN_WEBGPU_ONLY__ !== 'undefined' && __QUEEN_WEBGPU_ONLY__) || renderer
        ? renderer.attach(view) : view.getContext('2d');
      if (!presentation) throw new Error('Portrait presentation unavailable');
      views.set(view, presentation);
      stages.set(view, stage);
    },
    detach(view) {
      if (stages.get(view) !== stage) return;
      stages.delete(view);
      views.delete(view);
      renderer?.detach?.(view);
      if (!views.size && gl.releaseIdleSurfaces) {
        releaseTargets();
        gl.releaseIdleSurfaces();
      }
    },
    begin(view) {
      if (canvas.width !== view.width) canvas.width = view.width;
      if (canvas.height !== view.height) canvas.height = view.height;
    },
    canRender(view) { return !disposed && views.has(view) && (renderer?.canRender(view) ?? true); },
    canSubmitFrame() { return !disposed && (renderer?.canSubmitFrame?.() ?? true); },
    whenPresented(view) { return renderer?.whenPresented?.(view); },
    present(view) {
      const context = views.get(view);
      if ((typeof __QUEEN_WEBGPU_ONLY__ !== 'undefined' && __QUEEN_WEBGPU_ONLY__) || renderer) {
        renderer.present(gl, view, context);
        return;
      }
      context.globalCompositeOperation = 'copy';
      context.drawImage(canvas, 0, 0);
    },
    target(width, height) {
      const key = width + 'x' + height;
      let target = targets.get(key);
      if (target) targets.delete(key);
      else {
        if (targets.size === 2) {
          const oldest = targets.keys().next().value;
          targets.get(oldest).dispose();
          targets.delete(oldest);
        }
        target = createPortraitTarget(gl, width, height);
      }
      targets.set(key, target);
      return target;
    },
    get rearSnapshot() { return rear ??= createRearSnapshot(gl); },
    dispose() {
      if (disposed) return;
      disposed = true;
      signal?.removeEventListener('abort', stage.dispose);
      for (const view of views.keys()) stage.detach(view);
      releaseTargets();
      if (typeof __QUEEN_WEBGPU_ONLY__ === 'undefined' || !__QUEEN_WEBGPU_ONLY__) mouthObservers.delete(gl);
      disposePrograms();
      renderer?.dispose();
      canvas.width = canvas.height = 1;
    },
  };
  signal?.addEventListener('abort', stage.dispose, {once: true});
  return stage;
}
