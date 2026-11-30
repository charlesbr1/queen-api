import type { QueensDiademJewel, QueensPortraitAppearance, QueensPortraitAppearanceOptions, QueensPortraitSource } from './head/queens-stable-portrait.js';
import { QueensStablePortrait, type QueensStablePortraitOptions, type QueensStablePortraitDiagnostics } from './head/queens-stable-portrait.js';
import { QueensLipPresentation } from './buddy/speech/queens-lip-presentation.js';
import { createQueensSpeechPose, readQueensSpeechPoseInto, type QueensSpeechPose } from './buddy/speech/speech-pose.js';
import {
  PreparedSpeechRuntime, type PreparedSpeechAudioEnvironment, type PreparedSpeechAudioInput,
  type PreparedSpeech, type PrepareSpeechOptions, type PlayPreparedSpeechOptions,
  type ProgressiveSpeechSource, type PlayProgressiveSpeechOptions,
} from './engine/speech/prepared-speech.js';
import { DirectSpeechPresentation } from './speech/direct-speech-presentation.js';
import type { QueensFrontHairFrame, QueensPortraitCompositionFactory } from './portrait-composition.js';
import { isPortraitParts } from './head/stable-appearance/portrait-parts.mjs';
import { portraitStage } from './head/stable-appearance/portrait-stage.mjs';

export interface QueensPortraitPlayerOptions extends QueensStablePortraitOptions {
  readonly framesPerSecond?: 30 | 60;
  /** Leave the first frame and scheduling to an external view. */
  readonly manualRendering?: boolean;
  /** Attach the view on this context before the first portrait frame. */
  readonly composition?: QueensPortraitCompositionFactory;
  /** Faults stop rendering and speech. Dispose and load a fresh instance to recover. */
  readonly onFault?: (error: Error) => void;
}

const initialCompositionActivators = new WeakMap<QueensPortraitPlayer, (factory: QueensPortraitCompositionFactory, rendered: boolean, signal?: AbortSignal) => void>();
const appearanceCancellers = new WeakMap<QueensPortraitPlayer, () => Promise<void>>();
/** Internal lease handoff: no old view may commit a pending makeup afterwards. */
export function cancelPortraitAppearance(player: QueensPortraitPlayer): Promise<void> {
  return appearanceCancellers.get(player)?.() ?? Promise.resolve();
}
/** Internal host handoff: preserve public resume semantics without painting an
 * intermediate native frame or repeating a just-rendered replacement. */
export function activatePortraitComposition(player: QueensPortraitPlayer, factory: QueensPortraitCompositionFactory, rendered = false, signal?: AbortSignal): void {
  const activate = initialCompositionActivators.get(player);
  if (activate === undefined) throw new DOMException('Queen player disposed', 'AbortError');
  activate(factory, rendered, signal);
}

interface ResidentPortrait { key: string; portrait: QueensStablePortrait; width: number; height: number; retainDecodedMaterials: boolean | undefined }
interface PortraitTransition { controller: AbortController; signal: AbortSignal; finished: Promise<void>; complete(): void; }
interface PlayerEnvironment {
  requestFrame(callback: FrameRequestCallback): number;
  cancelFrame(id: number): void;
  mediaTimeMilliseconds(): number;
  audio?: PreparedSpeechAudioEnvironment;
}
const browserEnvironment = (): PlayerEnvironment => ({
  requestFrame: callback => requestAnimationFrame(callback),
  cancelFrame: id => { cancelAnimationFrame(id); },
  mediaTimeMilliseconds: () => performance.timeOrigin + performance.now(),
});
const asError = (value: unknown): Error => value instanceof Error ? value : new Error(String(value));

function validFrameRate(value: unknown): asserts value is 30 | 60 {
  if (value !== 30 && value !== 60) throw new RangeError('Queen frame rate must be 30 or 60 fps');
}
function validatePlayerOptions(value: unknown): void {
    if (value === null || typeof value !== 'object' || Object.keys(value).some(key => !['signal', 'maxBytes', 'framesPerSecond', 'onFault', 'composition', 'appearance', 'manualRendering', 'retainDecodedMaterials'].includes(key))) throw new TypeError('Unsupported Queen player option');
    const options = value as QueensPortraitPlayerOptions;
    if (options.onFault !== undefined && typeof options.onFault !== 'function') throw new TypeError('Queen onFault must be a function');
    if (options.framesPerSecond !== undefined) validFrameRate(options.framesPerSecond);
    if (options.manualRendering !== undefined && typeof options.manualRendering !== 'boolean') throw new TypeError('Invalid manual rendering option');
    if (options.composition !== undefined && typeof options.composition !== 'function') throw new TypeError('Queen composition must be a function');
}
function renderInitialPortrait(portrait: QueensStablePortrait, canvas: HTMLCanvasElement, options: QueensPortraitPlayerOptions): readonly [number, number] {
  options.signal?.throwIfAborted();
  const nativeSize = [canvas.width, canvas.height] as const;
  if (options.composition !== undefined) portrait.setComposition(options.composition);
  options.signal?.throwIfAborted(); if (!options.manualRendering) portrait.render(); options.signal?.throwIfAborted();
  return nativeSize;
}
function decodedMaterialRetention(retainDecodedMaterials: boolean | undefined) {
  return retainDecodedMaterials === undefined ? {} : { retainDecodedMaterials };
}
function replacementOptions(value: unknown) {
  if (value === null || typeof value !== 'object' || Object.keys(value).some(key => !['signal', 'maxBytes', 'composition', 'appearance', 'retainDecodedMaterials'].includes(key))) throw new TypeError('Unsupported Queen replacement option');
  const { composition, ...portraitOptions } = value as QueensStablePortraitOptions & Pick<QueensPortraitPlayerOptions, 'composition'>;
  if (composition !== undefined && typeof composition !== 'function') throw new TypeError('Queen composition must be a function');
  return { composition, portraitOptions };
}
/** Owns one final portrait, its render cadence and its synchronized audio.
 * It loads portrait data through the current archive validator.
 */
export class QueensPortraitPlayer {
  #portrait: QueensStablePortrait | undefined;
  #portraitKey: string | undefined;
  #standby: ResidentPortrait | undefined;
  readonly #canvas: HTMLCanvasElement;
  readonly #environment: PlayerEnvironment;
  readonly #speech: PreparedSpeechRuntime;
  readonly #presentation = new QueensLipPresentation();
  readonly #pose = createQueensSpeechPose();
  readonly #idlePose = createQueensSpeechPose();
  #interval: number;
  readonly #onFault: ((error: Error) => void) | undefined;
  readonly #retainDecodedMaterials: boolean | undefined;
  #activeMaterialRetention: boolean | undefined;
  #frame: number | null = null;
  #replacing = false;
  #portraitTransition: PortraitTransition | undefined;
  readonly #appearanceChanges = new Map<Promise<boolean>, AbortController>();
  #lastDiagnostics: QueensStablePortraitDiagnostics;
  #lastFrame = -Infinity;
  #active = true;
  #compositionAttached = false;
  #compositionNativeSize: readonly [number, number] | undefined;
  #fault: Error | null = null;
  #disposed = false;
  readonly #renderObservers = new Set<() => void>();
  #disposePromise: Promise<void> | null = null;
  readonly #lost = () => { this.#fail(new Error('Queen graphics context lost; reload the portrait after disposal')); };

  private constructor(portrait: QueensStablePortrait, canvas: HTMLCanvasElement,
    options: QueensPortraitPlayerOptions, environment: PlayerEnvironment = browserEnvironment()) {
    this.#retainDecodedMaterials = options.retainDecodedMaterials;
    this.#activeMaterialRetention = options.retainDecodedMaterials;
    this.#portrait = portrait; this.#lastDiagnostics = portrait.diagnostics; this.#canvas = canvas; this.#environment = environment;
    this.#interval = 1000 / (options.framesPerSecond ?? 30); this.#onFault = options.onFault;
    const lipSync = new DirectSpeechPresentation(this.#presentation, () => { this.#alive(); });
    this.#speech = new PreparedSpeechRuntime({
      lipSync, finiteTimelineTransportReady: () => !this.#disposed && this.#fault === null,
      ensureFiniteTimelineTransport: () => new Promise<void>(resolve => { this.#alive(); resolve(); }),
      setSilence: () => { if (!this.#disposed && this.#fault === null) this.#portrait?.setSpeechPose(this.#idlePose); },
      ...(environment.audio === undefined ? {} : { audioEnvironment: environment.audio }),
    });
    canvas.addEventListener('webglcontextlost', this.#lost);
    appearanceCancellers.set(this,()=>this.#cancelAppearanceChanges());
    initialCompositionActivators.set(this, (factory, rendered, signal) => {
      this.#alive(); signal?.throwIfAborted();
      if (!rendered) this.#attachComposition(factory);
      this.#alive(); signal?.throwIfAborted();
      this.#active = true;
      if (!rendered) this.renderNow();
      else this.#lastFrame = this.#environment.mediaTimeMilliseconds();
      this.#schedule();
    });
  }

  static async load(canvas: HTMLCanvasElement, source: QueensPortraitSource,
    options: QueensPortraitPlayerOptions = {}, sourceKey?: string): Promise<QueensPortraitPlayer> {
    validatePlayerOptions(options);
    const portrait = await QueensStablePortrait.load(canvas, source, {
      ...(options.signal === undefined ? {} : {signal:options.signal}),
      ...(options.maxBytes === undefined ? {} : {maxBytes:options.maxBytes}),
      ...(options.appearance === undefined ? {} : {appearance:options.appearance}),
      ...decodedMaterialRetention(options.retainDecodedMaterials),
    });
    let player: QueensPortraitPlayer | undefined;
    try {
      if (options.composition !== undefined) await portrait.prepareFrontHair();
      const nativeSize = renderInitialPortrait(portrait, canvas, options);
      player = new QueensPortraitPlayer(portrait, canvas, options); player.#portraitKey = sourceKey;
      player.#active = !options.manualRendering;
      if (player.#active) player.#schedule();
      if (options.composition !== undefined) {
        player.#compositionAttached = true; player.#compositionNativeSize = nativeSize;
        player.#lastFrame = player.#environment.mediaTimeMilliseconds();
      }
      return player;
    } catch (error) {
      if (player) await player.dispose(); else portrait.dispose();
      throw error;
    }
  }

  #alive(): void {
    if (this.#disposed) throw new DOMException('Queen player disposed', 'AbortError');
    if (this.#fault) throw this.#fault;
    if (this.#replacing) throw new Error('Queen portrait replacement in progress');
  }
  readonly #renderFrame: FrameRequestCallback = () => {
    this.#frame = null;
    if (this.#disposed || this.#fault || !this.#active || this.#replacing) return;
    try {
      const now = this.#environment.mediaTimeMilliseconds();
      if (now - this.#lastFrame >= this.#interval - 0.5) {
        this.#lastFrame = now;
        this.#renderPortrait(now);
      }
    } catch (error) { this.#fail(asError(error)); }
    this.#schedule();
  };
  #schedule(): void {
    if (this.#disposed || this.#fault || !this.#active || this.#replacing || this.#frame !== null) return;
    this.#frame = this.#environment.requestFrame(this.#renderFrame);
  }
  #beginPortraitTransition(signal?: AbortSignal): PortraitTransition {
    signal?.throwIfAborted();
    const controller=new AbortController();let complete!: () => void;
    const transition={controller,signal:signal===undefined?controller.signal:AbortSignal.any([controller.signal,signal]),
      finished:new Promise<void>(resolve=>{complete=resolve;}),complete:()=>complete()};
    this.#portraitTransition=transition;this.#replacing=true;this.#cancelFrame();return transition;
  }
  #endPortraitTransition(transition: PortraitTransition): void {
    if(this.#portraitTransition===transition)this.#portraitTransition=undefined;
    this.#replacing=false;
    try{this.#schedule();}finally{transition.complete();}
  }
  /** Replace portrait data on the same canvas, retaining the audio engine and
   * WebGL context. Callers must await this exclusive operation before setters.
   * Explicitly prewarmed pairs exchange their allocations; other replacements
   * release the previous GPU data before loading the next.
   */
  async replacePortrait(source: QueensPortraitSource,
    options: QueensStablePortraitOptions & Pick<QueensPortraitPlayerOptions, 'composition'> = {}, sourceKey?: string): Promise<void> {
    this.#alive();
    const { composition, portraitOptions: initialOptions } = replacementOptions(options);
    this.#detachForReplacement(composition);
    this.#alive();
    const transition=this.#beginPortraitTransition(options.signal),portraitOptions={...decodedMaterialRetention(this.#retainDecodedMaterials),...initialOptions,signal:transition.signal};
    let portrait: QueensStablePortrait | undefined;
    try {
      await this.#cancelAppearanceChanges();
      await this.#speech.stop();
      if (this.#disposed) throw new DOMException('Queen player disposed', 'AbortError');
      const retainDecodedMaterials=portraitOptions.retainDecodedMaterials;
      const usingStandby=sourceKey!==undefined&&this.#standby?.key===sourceKey
        &&this.#standby.retainDecodedMaterials===retainDecodedMaterials;
      const {appearance: _appearance,...preparationOptions}=portraitOptions;
      const prepared=!usingStandby&&isPortraitParts(source)
        ? this.#portrait?.prepareReplacement(source as Parameters<QueensStablePortrait['prepareReplacement']>[0],preparationOptions)
        : undefined;
      const cached = this.#exchangePortrait(usingStandby ? sourceKey : undefined);
      this.#presentation.deactivate();
      readQueensSpeechPoseInto(this.#idlePose, createQueensSpeechPose());
      portrait = cached?.portrait ?? await QueensStablePortrait.load(this.#canvas, prepared ? await prepared : source, portraitOptions);
      if(cached&&portraitOptions.appearance!==undefined)await portrait.setAppearance(portraitOptions.appearance,{signal:transition.signal});
      if (composition !== undefined) await portrait.prepareFrontHair();
      if (this.#replacementCancelled(transition.signal)) {
        portrait.dispose(); portrait = undefined;
        throw transition.signal.reason ?? new DOMException('Queen replacement cancelled', 'AbortError');
      }
      this.#prepareReplacementFrame(portrait, cached, composition, transition.signal);
      this.#portrait = portrait; this.#portraitKey = sourceKey; portrait = undefined;
      this.#activeMaterialRetention = retainDecodedMaterials;
      this.#lastFrame = -Infinity;
    } catch (error) {
      this.#compositionAttached = false; this.#compositionNativeSize = undefined;
      portrait?.dispose(); this.#fail(asError(error)); throw error;
    } finally { this.#endPortraitTransition(transition); }
    // Adornments can query the committed portrait once the exclusive handoff
    // has ended, even when no animation frame will follow this initial draw.
    try{for(const observer of this.#renderObservers)observer();}
    catch(error){this.#fail(asError(error));throw error;}
  }
  #detachForReplacement(composition: QueensPortraitCompositionFactory | undefined): void {
    if (composition === undefined) this.setComposition(undefined);
    else this.#attachComposition(undefined);
  }
  #exchangePortrait(sourceKey: string | undefined): ResidentPortrait | undefined {
  if (this.#portrait !== undefined) this.#lastDiagnostics = this.#portrait.diagnostics;
  const previous = this.#portrait, previousKey = this.#portraitKey;
  const cached = this.#takeStandby(sourceKey);
  if (cached === undefined) previous?.dispose();
  else if (previous !== undefined && previousKey !== undefined) this.#standby = {
    key: previousKey, portrait: previous, width: this.#canvas.width, height: this.#canvas.height,
    retainDecodedMaterials: this.#activeMaterialRetention,
  };
  else previous?.dispose();
  this.#portrait = undefined;
  return cached;
  }
  #takeStandby(sourceKey: string | undefined): ResidentPortrait | undefined {
    const cached = sourceKey !== undefined && this.#standby?.key === sourceKey ? this.#standby : undefined;
    if (cached === undefined) this.#standby?.portrait.dispose();
    this.#standby = undefined;
    return cached;
  }
  #replacementCancelled(signal: AbortSignal | undefined): boolean {
    return this.#disposed || signal?.aborted === true;
  }
  #prepareReplacementFrame(portrait: QueensStablePortrait, cached: ResidentPortrait | undefined,
    composition?: QueensPortraitCompositionFactory, signal?: AbortSignal): void {
  // Resident portraits share the canvas, but each owns its feature texture.
  // A viewport resize only updates the active portrait. Reconcile the
  // incoming texture before copying pixels into it, or old mouth/eye pixels
  // survive at the wrong coordinates. Stable-size swaps allocate nothing.
  const resized = cached !== undefined && (cached.width !== this.#canvas.width || cached.height !== this.#canvas.height);
  if (composition !== undefined) {
    const nativeSize = [this.#canvas.width, this.#canvas.height] as const;
    portrait.setComposition(composition); signal?.throwIfAborted();
    // With composition attached this records the fallback size without first
    // allocating the incoming portrait at an intermediate native resolution.
    portrait.resize(...nativeSize);
    this.#compositionAttached = true; this.#compositionNativeSize = nativeSize;
  } else if (resized) portrait.resize(this.#canvas.width, this.#canvas.height);
  portrait.setSpeechPose(this.#idlePose);
  // A cached texture is not the canvas's current frame. Present after the
  // idle pose is restored, including when the player's RAF is suspended.
  portrait.render();
  signal?.throwIfAborted();
  }
  hasPortrait(sourceKey: string): boolean {
    return !this.#disposed && !this.#fault && (this.#portraitKey === sourceKey || this.#standby?.key === sourceKey);
  }
  /** Warm one upcoming portrait on the SAME WebGL context before playback.
   * The visible portrait is restored before rendering resumes. At most two
   * portrait allocations are retained, and only one ever renders. */
  async preloadPortrait(source: QueensPortraitSource, sourceKey: string, options: QueensStablePortraitOptions = {}): Promise<void> {
    this.#alive(); options.signal?.throwIfAborted();
    const portraitOptions={...decodedMaterialRetention(this.#retainDecodedMaterials),...options};
    const {retainDecodedMaterials}=portraitOptions;
    if ((this.#portraitKey===sourceKey&&this.#activeMaterialRetention===retainDecodedMaterials)
      || (this.#standby?.key===sourceKey&&this.#standby.retainDecodedMaterials===retainDecodedMaterials)) return;
    this.#standby?.portrait.dispose(); this.#standby = undefined;
    this.#alive();
    const transition=this.#beginPortraitTransition(options.signal);
    const [width, height] = this.#compositionNativeSize ?? [this.#canvas.width, this.#canvas.height];
    let portrait: QueensStablePortrait | undefined;
    try {
      await this.#cancelAppearanceChanges();
      if (this.#disposed) throw new DOMException('Queen player disposed', 'AbortError');
      portrait = await QueensStablePortrait.load(this.#canvas, source, {...portraitOptions,signal:transition.signal});
      transition.signal.throwIfAborted();
      if (this.#disposed) throw new DOMException('Queen player disposed', 'AbortError');
      portrait.resize(width, height);
      // Exercise the angled pass too: its framebuffer and shader work must
      // happen before speech, rather than on the first travelling frame.
      portrait.setControls({ yaw: .5, pitch: 0, jawOpen: 0, blink: 0 }); portrait.render();
      portrait.setControls({ yaw: 0, pitch: 0, jawOpen: 0, blink: 0 }); portrait.render();
      this.#standby = { key: sourceKey, portrait, width, height, retainDecodedMaterials }; portrait = undefined;
    } finally {
      try{portrait?.dispose();}finally{
        try{this.#restoreActiveFrame(width,height);}finally{this.#endPortraitTransition(transition);}
      }
    }
  }
  #restoreActiveFrame(width: number, height: number): void {
    if (!this.#disposed && this.#portrait !== undefined) { this.#portrait.resize(width, height); this.#portrait.render(); }
  }
  /** Present the current pose. Capture requests a fresh canvas texture for a synchronous copy. */
  renderNow({ capture = false }: { capture?: boolean } = {}): void {
    this.#alive();
    try {
      const now = this.#environment.mediaTimeMilliseconds();
      const context = capture ? portraitStage(this.#canvas)?.gl : undefined;
      if (context?.renderForCapture) context.renderForCapture(this.#canvas, () => { this.#renderPortrait(now); });
      else this.#renderPortrait(now);
      this.#lastFrame = now;
    }
    catch (error) { this.#fail(asError(error)); throw error; }
  }
  #renderPortrait(now: number): void {
    // Immediate frames obey the same audio clock and manual articulation as
    // scheduled frames, including the first frame after a hidden interval.
    const pose = this.#presentation.sampleInto(now / 1000, this.#pose);
    this.#portrait?.setSpeechPose(pose ?? this.#idlePose);
    this.#portrait?.render();
    for (const observer of this.#renderObservers) observer();
  }
  /** Warm the embedded makeup on the current portrait without applying it. */
  async preloadMakeup(signal?: AbortSignal): Promise<void> {
    this.#alive();
    await this.#portrait?.preloadMakeup(signal);
  }
  /** Change makeup while retaining the current audio, articulation and head pose. */
  async setAppearance(update: QueensPortraitAppearance, options: QueensPortraitAppearanceOptions = {}): Promise<boolean> {
    this.#alive();
    if(!options||typeof options!=='object'||Object.keys(options).some(key=>key!=='signal'&&key!=='fadeMs'))throw new TypeError('Unknown appearance option');
    const portrait=this.#portrait;if(!portrait)throw new Error('Queen portrait unavailable');
    const controller=new AbortController(),signal=options.signal===undefined?controller.signal:AbortSignal.any([controller.signal,options.signal]);
    const change=portrait.setAppearance(update,{...options,signal});this.#appearanceChanges.set(change,controller);
    try {
      const applied=await change;
      if(this.#disposed||this.#replacing||this.#portrait!==portrait)return false;
      if(applied)this.renderNow();return applied;
    } finally {this.#appearanceChanges.delete(change);}
  }
  async #cancelAppearanceChanges(): Promise<void> {
    const pending=[...this.#appearanceChanges];
    for(const [,controller] of pending)controller.abort();
    await Promise.allSettled(pending.map(([change])=>change));
  }
  /** Attach a diadem to the current portrait and retain its audio and pose. */
  setDiadem(jewel: QueensDiademJewel | undefined, fadeMs = 0): void {
    this.#alive();
    if (!this.#portrait) throw new Error('Queen portrait unavailable');
    this.#portrait.setDiadem(jewel, fadeMs);
    this.renderNow();
  }
  get appearance() { return this.#portrait?.appearance ?? []; }
  /** Decode shoulder locks before presenting a body composed by the host. */
  async prepareFrontHair(signal?: AbortSignal): Promise<void> {
    await this.#prepareFrontHair(signal);
  }
  async #prepareFrontHair(signal?: AbortSignal): Promise<QueensStablePortrait> {
    this.#alive(); signal?.throwIfAborted();
    const portrait = this.#portrait;
    if (!portrait) throw new Error('Queen portrait unavailable');
    await portrait.prepareFrontHair();
    signal?.throwIfAborted(); this.#alive();
    if (this.#portrait !== portrait) throw new DOMException('Portrait was replaced', 'AbortError');
    return portrait;
  }
  /** Attach a view-owned composition. External schedulers can present it on their next frame. */
  setComposition(factory: QueensPortraitCompositionFactory | undefined, {render = true}: {render?: boolean} = {}): void {
    this.#alive();
    if (this.#attachComposition(factory) && render) this.renderNow();
  }
  /** Prepare the selected .hair before publishing a composed frame. */
  async setFrontHairComposition(frame: QueensFrontHairFrame, signal?: AbortSignal): Promise<void> {
    const portrait = await this.#prepareFrontHair(signal);
    signal?.throwIfAborted();
    if (this.#portrait !== portrait) throw new DOMException('Portrait was replaced', 'AbortError');
    this.setComposition(portrait.frontHairComposition(frame));
  }
  #attachComposition(factory: QueensPortraitCompositionFactory | undefined): boolean {
    if (factory === undefined && !this.#compositionAttached) return false;
    const nativeSize = this.#compositionNativeSize ?? [this.#canvas.width, this.#canvas.height] as const;
    this.#compositionAttached = false; this.#compositionNativeSize = undefined;
    this.#portrait?.setComposition(factory);
    this.#compositionAttached = factory !== undefined;
    if (this.#compositionAttached) this.#compositionNativeSize = nativeSize;
    return true;
  }
  get compositionActive(): boolean { return this.#compositionAttached && !this.#disposed; }
  /** Observe completed frames so adornments stay aligned with the face. */
  observeRender(observer: () => void): () => void {
    this.#alive(); this.#renderObservers.add(observer);
    return () => { this.#renderObservers.delete(observer); };
  }
  projectHeadPoint(point: readonly [number, number]): readonly [number, number] {
    this.#alive();
    if (this.#portrait === undefined) throw new Error('Queen portrait unavailable');
    return this.#portrait.projectHeadPoint(point);
  }
  projectHairPoint(point: readonly [number, number], layer: 'front' | 'rear' = 'front'): readonly [number, number] {
    this.#alive();
    if (this.#portrait === undefined) throw new Error('Queen portrait unavailable');
    return this.#portrait.projectHairPoint(point,layer);
  }
  /** Surface attachment including articulation, unlike rigid head adornments. */
  projectSurfacePoint(point: readonly [number, number]): readonly [number, number] {
    this.#alive();
    if (this.#portrait === undefined) throw new Error('Queen portrait unavailable');
    return this.#portrait.projectSurfacePoint(point);
  }
  #cancelFrame(): void {
    if (this.#frame !== null) this.#environment.cancelFrame(this.#frame);
    this.#frame = null;
  }
  #fail(error: Error): void {
    if (this.#disposed || this.#fault) return;
    this.#fault = error; this.#cancelFrame();
    void this.#speech.stop().catch(() => undefined);
    // An observer exception must not rearm the render loop or prevent cleanup.
    try { this.#onFault?.(error); } catch { /* The player is already stopped. */ }
  }
  setHeadMotionState(values: ArrayLike<number>): void { this.#alive(); this.#portrait?.setHeadMotionState(values); }
  /** Manual articulation used while no speech timeline is active. Audio takes priority. */
  setSpeechPose(pose: Readonly<QueensSpeechPose>): void { this.#alive(); readQueensSpeechPoseInto(this.#idlePose, pose); }
  /** Output-only stereo balance (-1 left, 0 unchanged centre, +1 right), smoothed over 150 ms. */
  setAudioPan(pan: number): void { this.#alive(); this.#speech.setAudioPan(pan); }
  resize(width: number, height: number): void {
    this.#alive();
    if (this.#portrait === undefined) return;
    this.#portrait.resize(width, height);
    if (this.#compositionAttached) this.#compositionNativeSize = [width, height];
    // Resizing clears the canvas. Restore the current pose before the browser
    // can present an empty head, including while playback/rendering is paused.
    this.renderNow();
  }
  setFramesPerSecond(framesPerSecond: 30 | 60): void {
    this.#alive();
    validFrameRate(framesPerSecond);
    this.#interval = 1000 / framesPerSecond;
  }
  setRenderingActive(active: boolean): void {
    this.#alive(); if (typeof active !== 'boolean') throw new TypeError('Rendering state must be boolean');
    const resuming = active && !this.#active;
    this.#active = active; this.#lastFrame = -Infinity;
    if (active) {
      // A resumed view can be presented before the browser delivers its next
      // animation callback. Restore its retained pose synchronously once.
      if (resuming) this.renderNow();
      this.#schedule();
    } else this.#cancelFrame();
  }
  async prepareSpeech(input: PreparedSpeechAudioInput, options: PrepareSpeechOptions) {
    this.#alive(); return this.#speech.prepare(input, options);
  }
  async playSpeech(prepared: PreparedSpeech, options: PlayPreparedSpeechOptions = {}) {
    this.#alive(); return this.#speech.play(prepared, options);
  }
  async playSpeechStream(source: ProgressiveSpeechSource, options: PlayProgressiveSpeechOptions = {}) {
    this.#alive(); return this.#speech.playProgressive(source, options);
  }
  stopSpeech(): Promise<void> { return this.#speech.stop(); }
  get playerState(): 'disposed' | 'faulted' | 'suspended' | 'running' { return this.#disposed ? 'disposed' : this.#fault ? 'faulted' : this.#active ? 'running' : 'suspended'; }
  get diagnostics() { return { ...(this.#portrait?.diagnostics ?? this.#lastDiagnostics), playerState: this.#disposed ? 'disposed' : this.#fault ? 'faulted' : this.#active ? 'running' : 'suspended' }; }
  dispose(): Promise<void> {
    if (this.#disposePromise) return this.#disposePromise;
    this.#disposed = true;
    const portrait = this.#portrait, standby = this.#standby?.portrait,transition=this.#portraitTransition;
    let appearanceCleanup=Promise.resolve();
    this.#portrait = undefined; this.#standby = undefined;
    // Publish the shared disposal promise before abort callbacks can re-enter.
    this.#disposePromise = Promise.resolve().then(async () => {
      const errors: unknown[] = [];
      try { if (portrait !== undefined) this.#lastDiagnostics = portrait.diagnostics; } catch (error) { errors.push(error); }
      for (const owned of [standby, portrait]) try { owned?.dispose(); } catch (error) { errors.push(error); }
      await appearanceCleanup;
      // A cached replacement/preload may own a local portrait outside these
      // fields. It must relinquish the canvas before disposal resolves.
      await transition?.finished;
      try { await this.#speech.destroy(); } catch (error) { errors.push(error); }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, 'Queen disposal failed');
    });
    appearanceCleanup=this.#cancelAppearanceChanges();transition?.controller.abort();
    initialCompositionActivators.delete(this);
    appearanceCancellers.delete(this);
    this.#renderObservers.clear(); this.#cancelFrame(); this.#canvas.removeEventListener('webglcontextlost', this.#lost);
    this.#presentation.deactivate();
    return this.#disposePromise;
  }
}
