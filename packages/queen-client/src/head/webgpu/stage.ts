import { createSharedPortraitStage } from '../stable-appearance/portrait-stage.mjs';
import { createPortraitWebGpuRenderer } from './renderer.mjs';

export interface QueensWebGPUStage {
  attach(canvas: HTMLCanvasElement): void;
  detach(canvas: HTMLCanvasElement): void;
  canRender(canvas: HTMLCanvasElement): boolean;
  canSubmitFrame(): boolean;
  whenPresented(canvas: HTMLCanvasElement): Promise<void> | undefined;
  dispose(): void;
}

export interface QueensWebGPUStageOptions {
  /** Default ('auto' or true) prefers BC7, then ASTC, ETC2 and RGBA. False uses RGBA. */
  colorCompression?: boolean | 'auto' | 'bc7' | 'astc' | 'etc2';
}

/** One WebGPU device for the live portrait canvases in a document. */
export async function createQueensWebGPUStage(
  signal: AbortSignal,
  options: QueensWebGPUStageOptions = {},
): Promise<QueensWebGPUStage> {
  const renderer = await createPortraitWebGpuRenderer(signal, {
    ...options,
    loadScene: async () => (await import('./catalogue.generated.mjs')).default,
  });
  try {
    signal.throwIfAborted();
    return createSharedPortraitStage({ renderer, signal });
  } catch (error) {
    renderer.dispose();
    throw error;
  }
}
