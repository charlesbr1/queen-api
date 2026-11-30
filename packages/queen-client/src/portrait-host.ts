import type { QueensPortraitSource } from './head/queens-stable-portrait.js';
import type { QueensWebGPUStage } from './head/webgpu/stage.js';
import { activatePortraitComposition, cancelPortraitAppearance, QueensPortraitPlayer, type QueensPortraitPlayerOptions } from './portrait-player.js';

export interface QueensPortraitLease {
  readonly player: QueensPortraitPlayer;
  /** Stops speech/rendering; retains one idle engine for the bounded idle period. */
  release(): Promise<void>;
}
export interface QueensPortraitAcquireOptions extends QueensPortraitPlayerOptions {
  /** Immutable content identity. Omit when source contents can change at the same URL. */
  readonly sourceKey?: string;
}

/** Exclusive, reusable engine on one canvas. Hosts can share a WebGPU stage.
 * Keeps one portrait, or two after explicit prewarming; no background render loop.
 */
export class QueensPortraitHost {
  readonly canvas: HTMLCanvasElement;
  readonly #idleMilliseconds: number;
  readonly #stage: QueensWebGPUStage | undefined;
  #player: QueensPortraitPlayer | undefined;
  #key: string | undefined;
  #retainDecodedMaterials: boolean | undefined;
  #busy = false;
  #disposed = false;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #pending: Promise<QueensPortraitPlayer> | undefined;
  #preparing: Promise<void> | undefined;
  #controller: AbortController | undefined;
  #cleanup: Promise<void> = Promise.resolve();
  #disposal: Promise<void> | undefined;
  #onFault: ((error: Error) => void) | undefined;
  readonly #fault = (error: Error): void => { this.#key = undefined; this.#onFault?.(error); };

  constructor(canvas: HTMLCanvasElement, idleMilliseconds = 30_000, stage?: QueensWebGPUStage) {
    if (!Number.isFinite(idleMilliseconds) || idleMilliseconds < 0 || idleMilliseconds > 60_000)
      throw new RangeError('Queen idle retention must be between 0 and 60000 ms');
    this.canvas = canvas; this.#idleMilliseconds = idleMilliseconds;
    this.#stage = stage;
    stage?.attach(canvas);
  }
  get leased(): boolean { return this.#busy; }
  async acquire(source: QueensPortraitSource,
    options: QueensPortraitAcquireOptions = {}): Promise<QueensPortraitLease> {
    if (this.#disposed) throw new DOMException('Queen host disposed', 'AbortError');
    if (this.#busy) throw new Error('Queen host already leased');
    if (!options || typeof options !== 'object' || Object.keys(options).some(key => !['signal','maxBytes','framesPerSecond','onFault','sourceKey','composition','appearance','retainDecodedMaterials'].includes(key))) throw new TypeError('Unsupported Queen host option');
    if (options.maxBytes !== undefined && (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1 || options.maxBytes > 96 * 1024 * 1024)) throw new RangeError('Invalid archive byte limit');
    if (options.framesPerSecond !== undefined && options.framesPerSecond !== 30 && options.framesPerSecond !== 60) throw new RangeError('Queen frame rate must be 30 or 60 fps');
    if (options.onFault !== undefined && typeof options.onFault !== 'function') throw new TypeError('Queen onFault must be a function');
    if (options.composition !== undefined && typeof options.composition !== 'function') throw new TypeError('Queen composition must be a function');
    if (options.retainDecodedMaterials !== undefined && typeof options.retainDecodedMaterials !== 'boolean') throw new TypeError('Invalid decoded material retention');
    const { sourceKey, onFault: _observer, ...rest } = options;
    if (sourceKey !== undefined && (typeof sourceKey !== 'string' || sourceKey.length === 0 || sourceKey.length > 200)) {
      throw new TypeError('Queen sourceKey must identify immutable contents');
    }
    const controller = new AbortController();
    const signal = options.signal === undefined ? controller.signal : AbortSignal.any([controller.signal, options.signal]);
    signal.throwIfAborted();
    this.#busy = true; clearTimeout(this.#idleTimer); this.#onFault = options.onFault;
    this.#controller = controller;
    const playerOptions = { ...rest, signal };
    const load = (async (): Promise<QueensPortraitPlayer> => {
      await this.#cleanup.catch(() => undefined); signal.throwIfAborted();
      if (this.#disposed) throw new DOMException('Queen host disposed', 'AbortError');
      let player = this.#player;
      let presented = true;
      if (player && (player.playerState === 'faulted' || this.#retainDecodedMaterials !== options.retainDecodedMaterials)) {
        await this.#evict(); signal.throwIfAborted(); player = undefined;
      }
      if (player === undefined) {
        player = await QueensPortraitPlayer.load(this.canvas, source, { ...playerOptions, onFault: this.#fault }, sourceKey);
        this.#player = player;
        this.#retainDecodedMaterials = options.retainDecodedMaterials;
      } else if (sourceKey === undefined || this.#key !== sourceKey) {
        await player.replacePortrait(source, { signal,
          ...(options.composition === undefined ? {} : { composition: options.composition }),
          ...(options.appearance === undefined ? {} : { appearance: options.appearance }),
          ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }) }, sourceKey);
      } else {presented = false;if(options.appearance!==undefined)await player.setAppearance(options.appearance,{signal});}
      if (options.maxBytes !== undefined && (player.diagnostics.archiveBytes ?? 0) > options.maxBytes) throw new RangeError('Queen archive exceeds size limit');
      signal.throwIfAborted();
      if (this.#disposed) throw new DOMException('Queen host disposed', 'AbortError');
      this.#key = sourceKey; player.setFramesPerSecond(options.framesPerSecond ?? 30);
      if (options.composition === undefined) player.setRenderingActive(true);
      else activatePortraitComposition(player, options.composition, presented, signal);
      signal.throwIfAborted();
      return player;
    })();
    this.#pending = load;
    try {
      const player = await load;
      let released: Promise<void> | undefined;
      return { player, release: () => released ??= this.#release() };
    } catch (error) {
      try { await this.#evict(); }
      finally { this.#busy = false; this.#onFault = undefined; }
      throw error;
    } finally { if (this.#pending === load) this.#pending = undefined; }
  }
  hasPortrait(sourceKey: string): boolean { return !this.#disposed && (this.#player?.hasPortrait(sourceKey) ?? false); }
  /** Explicit pre-playback warmup. The current lease keeps its engine and canvas. */
  async preload(source: QueensPortraitSource, sourceKey: string, signal?: AbortSignal): Promise<void> {
    if (this.#disposed || !this.#busy || this.#player === undefined) throw new Error('Queen host has no active lease');
    if (typeof sourceKey !== 'string' || sourceKey.length === 0 || sourceKey.length > 200) throw new TypeError('Invalid portrait identity');
    if (this.#preparing !== undefined) throw new Error('Queen portrait preparation already in progress');
    const ownerSignal = this.#controller!.signal;
    const combined = signal === undefined ? ownerSignal : AbortSignal.any([ownerSignal, signal]);
    combined.throwIfAborted();
    const preparing = this.#player.preloadPortrait(source, sourceKey, { signal: combined });
    this.#preparing = preparing;
    try { await preparing; }
    finally { if (this.#preparing === preparing) this.#preparing = undefined; }
  }
  async #release(): Promise<void> {
    const player = this.#player;
    this.#controller?.abort();
    try {
      // A cancelled warmup must relinquish this context before another view
      // can acquire it, otherwise its final render can overwrite the new face.
      await this.#preparing?.catch(() => undefined);
      if(player)await cancelPortraitAppearance(player);
      await player?.stopSpeech();
      if (player?.playerState !== 'faulted' && player?.compositionActive === true) player.setComposition(undefined);
      if (!this.#disposed && player?.playerState !== 'faulted') player?.setRenderingActive(false);
      else await this.#evict();
    } catch (error) { await this.#evict(); throw error; }
    finally {
      this.#busy = false; this.#onFault = undefined;
      if (!this.#disposed) this.#idleTimer = setTimeout(() => {
        this.#cleanup = this.#evict(); void this.#cleanup.catch(() => undefined);
      }, this.#idleMilliseconds);
    }
  }
  #evict(): Promise<void> {
    const player = this.#player; this.#player = undefined; this.#key = undefined;
    if (player !== undefined) this.#cleanup = this.#cleanup.catch(() => undefined).then(async () => { await player.dispose(); });
    return this.#cleanup;
  }
  dispose(): Promise<void> {
    if (this.#disposal !== undefined) return this.#disposal;
    this.#disposed = true; this.#controller?.abort(); clearTimeout(this.#idleTimer);
    this.#disposal = (async () => {
      await this.#pending?.catch(() => undefined);
      await this.#preparing?.catch(() => undefined);
      try { await this.#evict(); }
      finally { this.#stage?.detach(this.canvas); this.#onFault = undefined; this.#busy = false; }
    })();
    return this.#disposal;
  }
}
