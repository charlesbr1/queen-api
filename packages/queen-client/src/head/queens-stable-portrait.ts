import {createFrontHairComposition} from "../body/front-hair-composition.mjs";
import {makeupInterpolation} from "../appearance/makeup-interpolation.mjs";
import {loadStablePortrait,submitStablePortraitPrograms} from './stable-appearance/StablePortraitRenderer.mjs';
import type { QueensFrontHairFrame, QueensFrontHairLayer, QueensPortraitCompositionFactory } from '../portrait-composition.js';
import {isPreparedPortrait,preparePortraitSource,readPreparedPortrait,retainPreparedMakeup,retainPreparedPortrait} from './stable-appearance/prepared-portrait.mjs';
import {makeupBaseMaterials,preloadStylePixels,readPortraitStyle,prepareOwnedStylePack,prepareStyledMaterials} from '../appearance/portrait-style.mjs';
import {readPortraitHair} from '../appearance/portrait-hair.mjs';
import {prepareDiademJewel,readPreparedDiadem} from '../appearance/diadem-jewel.mjs';
import {createDiademLayer} from '../appearance/diadem-layer.mjs';
import {LIMITS} from './stable-appearance/schema.mjs';
import {readStableSource} from './stable-appearance/source.mjs';
import {isPortraitParts,prepareQueensPortraitParts as prepareParts,readPortraitParts} from './stable-appearance/portrait-parts.mjs';
import {portraitGL,portraitStage} from './stable-appearance/portrait-stage.mjs';
import {submitBodyProgram} from '../body/body-compositor.mjs';
import {prepareBodyJunction} from '../body/body-junction.mjs';
import {QUEENS_HEAD_MOTION_CHANNEL_COUNT} from '@cercle/queen-commons/internal/buddy/motion/queens-motion-layout';
import {copyQueensSpeechPose,createQueensSpeechPose,QUEENS_REST_SPEECH_POSE,readQueensSpeechPoseInto,type QueensSpeechPose} from '../buddy/speech/speech-pose.js';
import {composeStablePortraitControls,composeStableSpeechArticulation,shapeStableSpeechPose,type StableSpeechArticulation,type StableSpeechRefinement} from './stable-appearance/speech-controls.js';

export interface QueensStablePortraitControls {
  /** Normalized calibrated angle, [-1, 1]; current catalogue spans +/-16 degrees. */
  readonly yaw: number;
  /** Normalized calibrated angle, [-1, 1]; current catalogue spans +/-9 degrees. */
  readonly pitch: number;
  readonly jawOpen: number;
  /** Bilateral closure, 0 open to 1 closed. The renderer blends lid skin and lashes;
   * callers provide the blink trajectory, without a separate lower-lid offset. */
  readonly blink: number;
  /** Canonical face opening, [-0.16, 1]. When omitted, jawOpen drives the same speech surface. */
  readonly speechOpening?: number;
  /** Canonical width for the shared speech surface, [-1, 1]. */
  readonly speechWidth?: number;
  /** Local commissure contact during speech, [0, 1]; zero preserves the authored aperture. */
  readonly speechContact?: number;
  /** Lower-lip contact with the observed upper incisors, [0, 1]. */
  readonly speechLabiodental?: number;
  /** Bounded central tongue elevation, [0, 1]. */
  readonly speechTongueTip?: number;
  /** Additional lip projection in head space, [0, 1], independent of width. */
  readonly speechProtrusion?: number;
  /** Mandibular accompaniment, [0, 1]; omitted follows speechOpening. */
  readonly speechJaw?: number;
  /** Explicit local lip stretch, [0, 1]; separate from the two-channel speech basis. */
  readonly mouthStretch?: number;
  /** Positive roll is clockwise. */
  readonly roll?: number;
  /** Signed expression: negative frowns, positive lifts and gently spreads. */
  readonly brow?: number;
  readonly eyeHorizontal?: number;
  readonly eyeVertical?: number;
  /** Anatomical left closure, [0, 1], combined with the bilateral blink. */
  readonly winkLeft?: number;
  /** Anatomical right closure, [0, 1], combined with the bilateral blink. */
  readonly winkRight?: number;
  readonly mouthCornerLeft?: number;
  readonly mouthCornerRight?: number;
  /** Local mouth width, [-1, 1]. */
  readonly mouthWidth?: number;
  /** Local corner elevation, [-1, 1], positive raises the corners. */
  readonly mouthCorner?: number;
}

/** Opaque decoded portrait from prepare(); reuse only with this module instance.
 * Release it when no future load/preload needs it. Not a serializable archive. */
export interface QueensPreparedPortrait { readonly archiveBytes: number; dispose(): void; }
export type QueensDiademJewel = Awaited<ReturnType<typeof prepareDiademJewel>>;
type PortraitFile = string | URL | ArrayBuffer | ArrayBufferView;
/** One common archive, its natural materials and an optional independent haircut. */
export interface QueensPortraitParts {
  readonly queen: PortraitFile;
  readonly makeup: PortraitFile;
  readonly hair?: PortraitFile;
}
/** Explicit opt-in for one complete generated portrait archive. */
export interface QueensStandalonePortrait { readonly standalone: PortraitFile; }
export type QueensPortraitSource = QueensPortraitParts | QueensPreparedPortrait | QueensStandalonePortrait;

export interface QueensStablePortraitOptions {
  readonly signal?: AbortSignal;
  /** Download limit across the whole portrait, at most the format's archive resource limit. */
  readonly maxBytes?: number;
  readonly appearance?: QueensPortraitAppearance;
  /** Set false for playback views that can decode again on a later appearance change. */
  readonly retainDecodedMaterials?: boolean;
}

/** Share the verification of the common .queen between loaders in this SDK instance. */
export function prepareQueensPortraitParts(parts: QueensPortraitParts,
  options: Pick<QueensStablePortraitOptions, 'signal' | 'maxBytes'> = {}): QueensPortraitParts {
  return prepareParts(parts, options) as QueensPortraitParts;
}
export type QueensPortraitStyleSource = string | URL | ArrayBuffer | ArrayBufferView;
/** One independently selectable haircut per .hair file. */
export type QueensPortraitHairSource = string | URL | ArrayBuffer | ArrayBufferView;
/** Select one makeup from a .makeup containing several variants. */
export interface QueensPortraitStyleSelection { readonly source: QueensPortraitStyleSource; readonly variant: string; }
export interface QueensEmbeddedPortraitStyleSelection { readonly variant: string; }
export type QueensPortraitMakeupLook = 'naturel' | 'jour' | 'soir';
/** Omitted categories retain their selection; null restores the base material. */
export interface QueensPortraitAppearance {
  readonly hair?: QueensPortraitHairSource | null;
  /** Select both slots from the makeup included in a split portrait. */
  readonly makeup?: QueensPortraitMakeupLook;
  readonly mouth?: QueensPortraitStyleSource | QueensPortraitStyleSelection | QueensEmbeddedPortraitStyleSelection | null;
  readonly eyes?: QueensPortraitStyleSource | QueensPortraitStyleSelection | QueensEmbeddedPortraitStyleSelection | null;
}
export interface QueensPortraitAppearanceOptions {
  readonly signal?: AbortSignal;
  /** Blend pigments on compatible in-place makeup textures. */
  readonly fadeMs?: number;
}
export interface QueensPortraitStyleInfo { readonly id: string; readonly name: string; readonly category: 'mouth' | 'eyes' | 'hair'; readonly reviewState: 'draft' | 'approved'; readonly bytes: number; }
type DecodedAppearance = Partial<Record<'mouth' | 'eyes' | 'hair', Promise<any> | null>>;
type EmbeddedMakeup = Awaited<ReturnType<typeof readPortraitParts>>['makeup'];
type EncodedFrontHair = Awaited<ReturnType<typeof readPortraitParts>>['frontHair'];
type FrontHair = readonly QueensFrontHairLayer[] | undefined;
function deferFrontHair(encoded: EncodedFrontHair) {
  if (!encoded) return undefined;
  let decode: AbortController | undefined;
  let ready: FrontHair;
  let pending: Promise<FrontHair> | undefined;
  function clear() {
    decode?.abort();
    decode = ready = pending = undefined;
  }
  return {
    get ready() { return ready; },
    load() {
      if (pending) return pending;
      if (!encoded) return Promise.resolve(undefined);
      const layers = encoded;
      decode = new AbortController();
      const {signal} = decode;
      pending = prepareBodyJunction({images: Object.fromEntries(layers.map(lock => [lock.id, lock]))}, {signal})
        .then(({materials}) => {
          if (signal.aborted) return undefined;
          return ready = layers.map(({id, rect, contact}) => ({
            id, rect, contact, pixels: materials[id].pixels,
          }));
        }).catch(error => {
          if (!signal.aborted) console.warn('Unable to decode the optional shoulder hair', error);
          return undefined;
        });
      return pending;
    },
    clear,
    dispose() {
      clear();
      encoded = undefined;
    },
  };
}
type FrontHairSource = ReturnType<typeof deferFrontHair>;
function validateAppearance(update: unknown): asserts update is QueensPortraitAppearance {
  if(!update||typeof update!=='object'||Array.isArray(update)||Object.keys(update).some(k=>!['mouth','eyes','hair','makeup'].includes(k)))throw new TypeError('Unknown appearance category');
  if(Object.values(update).some(v=>v===undefined))throw new TypeError('Use null to restore an appearance slot');
  if('makeup' in update && (!['naturel','jour','soir'].includes(update.makeup as string) || 'mouth' in update || 'eyes' in update))throw new TypeError('Select a makeup look or individual slots');
}
const embeddedPacks = new WeakMap<Uint8Array, ReturnType<typeof prepareOwnedStylePack>>();
async function readSelectedStyle(source: NonNullable<QueensPortraitAppearance['mouth']>, makeup: EmbeddedMakeup, signal?: AbortSignal) {
  if (typeof source === 'object' && 'variant' in source && !('source' in source)) {
    if (!makeup || Object.keys(source).length !== 1) throw new TypeError('An embedded .makeup and a variant are required');
    signal?.throwIfAborted();
    let pack = embeddedPacks.get(makeup.bytes);
    if (!pack) {
      const bytes = makeup.bytes;
      pack = prepareOwnedStylePack(bytes).catch(error => { embeddedPacks.delete(bytes); throw error; });
      embeddedPacks.set(bytes, pack);
    }
    const select = await pack;
    signal?.throwIfAborted();
    const style = select(source.variant);
    if (style.manifest.baseSha256 !== makeup.queenSha256) throw new RangeError('Makeup belongs to another .queen');
    return {...style, haircutDigests: makeup.haircutDigests};
  }
  return readPortraitStyle(source, {signal});
}
function selectAppearance(update: QueensPortraitAppearance, previous: DecodedAppearance, makeup: EmbeddedMakeup, signal?: AbortSignal): DecodedAppearance {
  const {makeup: look, ...slots} = update;
  if (look === 'naturel') { slots.mouth = null; slots.eyes = null; }
  else if (look) {
    if (!makeup) throw new TypeError('This portrait has no embedded .makeup');
    const [mouth, eyes] = makeup.looks[look];
    slots.mouth = {variant: mouth}; slots.eyes = {variant: eyes};
  }
  const selection={...previous};
  for(const [category,source] of Object.entries(slots)){
    selection[category as 'mouth'|'eyes'|'hair']=source===null?null:(category==='hair'?readPortraitHair(source,{signal}):readSelectedStyle(source,makeup,signal)).then((style: any)=>{
      if(style.manifest.category!==category)throw new TypeError('Style category differs from appearance slot');return style;
    });
  }
  return selection;
}
function resolveAppearance(selection: DecodedAppearance) { return Promise.all(Object.values(selection).filter((value): value is Promise<any>=>value!=null)); }
function appearanceInfo(styles: any[]): QueensPortraitStyleInfo[] {
  return styles.map(s=>({id:s.manifest.id,name:s.manifest.name,category:s.manifest.category,reviewState:s.manifest.reviewState,bytes:s.bytes}));
}
type MakeupRect = [number, number, number, number];
type MakeupTargets = Map<string, Map<number, MakeupRect>>;
function makeupTargets(styles: any[]): MakeupTargets {
  const targets: MakeupTargets = new Map();
  for (const {patches} of styles) for (const {group, index, destination, size} of patches) {
    let indices = targets.get(group);
    if (!indices) targets.set(group, indices = new Map());
    const [x,y]=destination,[w,h]=size,previous=indices.get(index);
    if(!previous)indices.set(index,[x,y,w,h]);
    else{
      const left=Math.min(x,previous[0]),top=Math.min(y,previous[1]);
      indices.set(index,[left,top,Math.max(x+w,previous[0]+previous[2])-left,Math.max(y+h,previous[1]+previous[3])-top]);
    }
  }
  return targets;
}
// Both the archive and its material views are privately owned, immutable bytes.
const appearanceDigests = new WeakMap<Uint8Array, string | Promise<string>>();
async function prepareAppearance(baseBytes: Uint8Array,baseSha256: string,basePrepared: QueensPreparedPortrait,styles: any[],independentCut: boolean,signal?: AbortSignal,targets?: MakeupTargets) {
  const digests=appearanceDigests;
  const base=readPreparedPortrait(basePrepared),hair=styles.find(s=>s.manifest.category==='hair');
  let temporary: QueensPreparedPortrait | undefined;
  try {
    temporary=hair?await preparePortraitSource(baseBytes,{signal,hair,baseSha256,baseData:base}):undefined;
    const prepared=temporary??basePrepared,data=temporary?readPreparedPortrait(temporary):base;
    // Embedded pigments are bound to the common .queen. A selected cut can
    // change only the texture on charts owned by its .hair.
    const pigments = styles.filter(s=>s.manifest.category!=='hair').map(style => style.haircutDigests ? {
      ...style, manifest: {...style.manifest, baseSha256},
      patches: style.patches.map((patch: {group: string; index: number; baseImageSha256: string}) => ({
        ...patch, baseImageSha256: style.haircutDigests.get(patch.group + ':' + patch.index) ?? patch.baseImageSha256,
      })),
    } : style);
    const materials=await prepareStyledMaterials(data.decoded,data.materials,baseSha256,pigments,{signal,bindingDecoded:base.decoded,skipInvisible:!!hair||independentCut,digests,targets});
    return{prepared,data,materials,dispose(){temporary?.dispose();}};
  }catch(error){temporary?.dispose();throw error;}
}
type PortraitCanvas = HTMLCanvasElement | OffscreenCanvas;
const initializedCanvases = new WeakSet<PortraitCanvas>();
type PortraitPrograms = ReturnType<typeof submitStablePortraitPrograms>;
type PortraitMaterialPreparation = (data: any, settings: any, signal: AbortSignal) => Promise<any>;
type StagePreparation = {
  prepareMaterials?: PortraitMaterialPreparation | undefined;
  validateGeometry?: ((reference: Float32Array, indices: Uint32Array, vertices: number, signal?: AbortSignal) => Promise<void>) | undefined;
  waitForPrograms?: boolean;
  retainMaterialCache?: boolean;
};
type MouthMaterialReference = {lease: unknown; release(): void};
type RetainedMouth = {materials: MouthMaterialReference; selection: DecodedAppearance};
const mouthGroups = ['mouth','oral','commissural'];
function usesSameEmbeddedMouth(previous: any[], next: any[]) {
  const affectingMouth = (styles: any[]) => styles.filter(style =>
    style.patches?.some((patch: {group: string})=>mouthGroups.includes(patch.group)));
  const before=affectingMouth(previous),after=affectingMouth(next);
  return before.length===after.length&&after.every((style,index)=>style.haircutDigests&&before[index].haircutDigests&&
    style.manifest.id===before[index].manifest.id);
}
const preparedSources = new WeakMap<object, {
  bytes: Uint8Array; independentCut: boolean; token: QueensPreparedPortrait; makeup: EmbeddedMakeup; frontHair: EncodedFrontHair;
  assembledSha256: string | undefined;
  warmup?: {canvas: PortraitCanvas; programs: PortraitPrograms};
  retainedMouth?: RetainedMouth;
  replacement: boolean;
  materialCache?: StagePreparation;
} | null>();
export interface QueensStablePortraitDiagnostics {
  readonly diagnostic: true;
  readonly productionAccepted: false;
  readonly visualAccepted: false;
  readonly controlUnits: 'calibrated-angle-fractions';
  readonly requestedDegreesPerUnit: Readonly<{yaw: number; pitch: number}>;
  readonly controlDomain: 'abs(yaw)+abs(pitch)<=1' | 'max(abs(yaw),abs(pitch))<=1';
  readonly simultaneousExpressions: true;
  /** Current calibrated basis; does not imply all original rig morphs exist. */
  readonly speechBasisChannels: readonly ['opening', 'width'];
  /** Canonical signals before stable-renderer limits; null in low-level mode. */
  readonly speechArticulation: Readonly<StableSpeechArticulation> | null;
  readonly archiveBytes: number;
  readonly gpuTextureBytes: number;
  readonly state: string;
  readonly motion: {
    readonly supported: boolean;
    readonly maximumProjectionResidualPx: number|null;
    readonly nativeDepth: null|{readonly gain:number;readonly requestedGain?:number;readonly reason?:string;readonly geometryMargin?:{readonly poses:number;readonly continuousDomainCertificate:false}};
    readonly speech: null|{readonly kind:string;readonly sourceArchiveSha256:string;readonly neutralRenderSha256:string;readonly sites:number;readonly triangles:number;readonly boundVertices:number;readonly terms:number;readonly interocularPx:number};
    readonly rollDegreesPerUnit: number;
    readonly controls: Readonly<{yaw:number;pitch:number;roll:number;brow:number;speechOpening?:number;speechWidth?:number}>;
  };
  readonly localMouth: {readonly textureBank:null|{readonly kind:string;readonly anchors:readonly number[];readonly coverage:number;readonly frontalFallbackCoverage:number;readonly centreShiftLocal:number;readonly nodes:readonly {readonly layer:number;readonly weight:number}[];readonly oralNodes:readonly {readonly layer:number;readonly weight:number}[];readonly oralReveal:number};readonly frame: readonly number[];readonly noseFloor: number;readonly width: number;readonly corner: number;readonly speechGeometry:boolean;readonly apertureGain:number;readonly apertureIncreaseIOD:number};
}
interface StablePortraitBackend {
  readonly angularLimits: QueensStablePortraitDiagnostics['requestedDegreesPerUnit'];
  readonly independentHeadAxes: boolean;
  readonly preserveSpeechSmile: boolean;
  readonly mouthDiagnostics: QueensStablePortraitDiagnostics['localMouth'];
  readonly motionDiagnostics: QueensStablePortraitDiagnostics['motion'];
  readonly stats: { readonly archiveBytes: number; readonly gpuTextureBytes: number };
  readonly state: string;
  setControls(controls: QueensStablePortraitControls): number;
  projectHeadPoint(point: readonly [number, number]): readonly number[];
  projectSurfacePoint(point: readonly [number, number]): readonly number[];
  projectHairPoint(point: readonly [number, number], layer: 'front' | 'rear'): readonly number[];
  render(): void;
  setComposition(factory: QueensPortraitCompositionFactory | undefined): void;
  setHeadOverlay(draw: ((chartHeight: number) => void) | undefined): void;
  transferCompositionTo?(next: StablePortraitBackend): boolean;
  canUpdateMakeup?(targets: MakeupTargets): boolean;
  updateMakeup?(materials: unknown, targets: MakeupTargets): void;
  retainMouthMaterials?(): MouthMaterialReference | undefined;
  resize(width: number, height: number): void;
  dispose(): void;
}
function validatePortraitOptions(value: unknown): void {
  if (value === null || typeof value !== 'object' || Object.keys(value).some(key => !['signal','maxBytes','appearance','retainDecodedMaterials'].includes(key))) throw new TypeError('Unsupported final portrait option');
  const options = value as QueensStablePortraitOptions;
  if (options.retainDecodedMaterials !== undefined && typeof options.retainDecodedMaterials !== 'boolean') throw new TypeError('Invalid decoded material retention');
  const limit = options.maxBytes ?? LIMITS.archive;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > LIMITS.archive) throw new RangeError('Invalid archive byte limit');
}
async function portraitSource(source: QueensPortraitSource, options: QueensStablePortraitOptions) {
  const saved = typeof source === 'object' ? preparedSources.get(source) : undefined;
  if (saved === null) throw new DOMException('Prepared portrait disposed or already used', 'AbortError');
  if (saved || isPreparedPortrait(source)) {
    const prepared = saved?.token ?? source as QueensPreparedPortrait;
    const archiveBytes = (source as QueensPreparedPortrait).archiveBytes;
    if (archiveBytes > (options.maxBytes ?? LIMITS.archive)) throw new RangeError('Queen archive exceeds size limit');
    readPreparedPortrait(prepared);
    // Transfer a replacement's token and GPU leases before yielding to another load.
    if (saved?.replacement) preparedSources.set(source as QueensPreparedPortrait, null);
    return {input: prepared, independentCut: saved?.independentCut ?? false, archiveBytes,
      preparedBytes: saved?.bytes, makeup: saved?.makeup, frontHair: saved?.frontHair,
      assembledSha256: saved?.assembledSha256, warmup: saved?.warmup, retainedMouth: saved?.retainedMouth, replacement: saved?.replacement ?? false, materialCache: saved?.materialCache};
  }
  if (typeof source === 'object' && source !== null && 'standalone' in source && Object.keys(source).length === 1) {
    const input = await readStandaloneArchive(source.standalone, options);
    return {input, archiveBytes: input.byteLength, independentCut: false, replacement: false};
  }
  if (!isPortraitParts(source)) throw new TypeError('Expected split portrait files (.queen and .makeup) or an explicit standalone archive');
  const {bytes, independentCut, archiveBytes, makeup, frontHair, assembledSha256} = await readPortraitParts(source, options);
  return {input: bytes, independentCut, archiveBytes, preparedBytes: undefined, makeup, frontHair, assembledSha256,
    warmup: undefined, retainedMouth: undefined, replacement: false, materialCache: undefined};
}
async function readStandaloneArchive(source: PortraitFile, options: QueensStablePortraitOptions) {
  options.signal?.throwIfAborted();
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    if (source.byteLength > (options.maxBytes ?? LIMITS.archive)) throw new RangeError('Queen archive exceeds size limit');
    return source instanceof ArrayBuffer ? new Uint8Array(source.slice(0)) :
      Uint8Array.from(new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
  }
  return await readStableSource(source, options) as Uint8Array;
}
/** Portable portrait with measured FLUX views and native expressions.
 * The archive contains all rendering data. Angles are calibrated estimates,
 * not a guarantee of the composite image's exact physical head rotation.
 * Archives remain diagnostic until their visual review is complete.
 */
export class QueensStablePortrait {
  #renderer: StablePortraitBackend;
  readonly #canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly #independentCut: boolean;
  readonly #archiveBytes: number;
  #assembledSha256: string | undefined;
  readonly #frontHairFrames = new WeakMap<QueensPortraitCompositionFactory, QueensFrontHairFrame>();
  #diadem: {jewel: QueensDiademJewel; layer: ReturnType<typeof createDiademLayer>; shownAt: number; fadeMs: number} | undefined;
  #makeup: EmbeddedMakeup;
  #frontHair: FrontHairSource;
  #baseBytes: Uint8Array | undefined;
  readonly #privatePrepared: QueensPreparedPortrait | undefined;
  readonly #materialCache: StagePreparation | undefined;
  #makeupPreload: Promise<{base: QueensPreparedPortrait; targets: MakeupTargets}> | undefined;
  readonly #makeupPreloadLifetime = new AbortController();
  #appearanceSerial = 0;
  #appearanceQueue: Promise<void> = Promise.resolve();
  #desiredStyles: DecodedAppearance = {};
  #activeStyles: DecodedAppearance = {};
  #appearanceInfo: readonly QueensPortraitStyleInfo[] = [];
  #disposed = false;
  #size: readonly [number,number];
  #composition: QueensPortraitCompositionFactory | undefined;
  #compositionRevision = 0;
  #appliedControls: QueensStablePortraitControls = {yaw:0,pitch:0,jawOpen:0,blink:0};
  readonly #headMotion = new Float64Array(QUEENS_HEAD_MOTION_CHANNEL_COUNT);
  readonly #speechPose = createQueensSpeechPose();
  readonly #nextHead = new Float64Array(QUEENS_HEAD_MOTION_CHANNEL_COUNT);
  readonly #nextSpeech = createQueensSpeechPose();
  readonly #controls = { yaw:0, pitch:0, jawOpen:0, blink:0 };
  readonly #articulation = { speechOpening:0, speechWidth:0, mouthCorner:0, mouthStretch:0 };
  readonly #smileHead = new Float64Array(QUEENS_HEAD_MOTION_CHANNEL_COUNT);
  readonly #smileGains = { width:1, corners:1 };
  #speechRoundingGain = 0;
  #speechRefinement?: StableSpeechRefinement;
  #semanticControls = false;
  private constructor(renderer: StablePortraitBackend,canvas: HTMLCanvasElement | OffscreenCanvas,baseBytes: Uint8Array | undefined,independentCut: boolean,archiveBytes: number,makeup: EmbeddedMakeup,frontHair: FrontHairSource,prepared: QueensPreparedPortrait | undefined,materialCache?: StagePreparation) {
    this.#renderer=renderer;this.#canvas=canvas;this.#baseBytes=baseBytes;this.#size=[canvas.width,canvas.height];
    this.#independentCut=independentCut;
    this.#archiveBytes=archiveBytes;
    this.#makeup=makeup;
    this.#frontHair=frontHair;
    this.#privatePrepared=prepared;
    this.#materialCache=materialCache;
  }
  /** Validate and decode the next portrait without taking a renderer lease. */
  static async prepare(source: QueensPortraitParts, options: Omit<QueensStablePortraitOptions, 'appearance'> = {}): Promise<QueensPreparedPortrait> {
    return this.#prepare(source, options);
  }
  /** Prepare CPU data and submit shader links before taking a shared stage render slot. */
  static prepareForStage(canvas: HTMLCanvasElement, source: QueensPortraitParts,
    options: Omit<QueensStablePortraitOptions, 'appearance'> & Omit<StagePreparation, 'prepareMaterials'> = {},
    prepareMaterials?: PortraitMaterialPreparation) {
    if (!portraitStage(canvas)) throw new Error('Shared portrait stage required');
    const {waitForPrograms = true, retainMaterialCache = true, validateGeometry, ...portraitOptions} = options;
    return this.#prepare(source, portraitOptions, undefined, canvas, {prepareMaterials,waitForPrograms,retainMaterialCache,validateGeometry});
  }
  static async #prepare(source: QueensPortraitParts, options: Omit<QueensStablePortraitOptions, 'appearance'>,
    reuse?: {makeup: EmbeddedMakeup; data?: ReturnType<typeof readPreparedPortrait>; mouth?: RetainedMouth},canvas?:PortraitCanvas,
    {prepareMaterials,waitForPrograms=true,retainMaterialCache=true,validateGeometry}:StagePreparation={}): Promise<QueensPreparedPortrait> {
    validatePortraitOptions(options);
    if('appearance' in options)throw new TypeError('Select appearance when loading or with setAppearance; prepared bases remain reusable');
    const stage=canvas&&portraitStage(canvas);
    const bodyProgram=stage&&submitBodyProgram(stage.gl,true);
    const {bytes, independentCut, archiveBytes, makeup, frontHair, assembledSha256} = await readPortraitParts(source, options);
    const matchingBase = makeup && reuse?.makeup && makeup.queenSha256 === reuse.makeup.queenSha256 &&
      makeup.naturalSha256 === reuse.makeup.naturalSha256;
    const shared = matchingBase ? reuse?.data : undefined;
    const retainedMouth=matchingBase?reuse?.mouth:undefined;
    if(!retainedMouth)reuse?.mouth?.materials.release();
    let warmup:{canvas:PortraitCanvas;programs:PortraitPrograms}|undefined;
    let token:QueensPreparedPortrait;
    try{
      token=await preparePortraitSource(bytes,{...options,owned:true,imageDigests:appearanceDigests,baseData:shared,validateGeometry,
        ...(stage?{prepareMaterials,precomputeEyes:true}:{}),onDecoded:canvas?
        (manifest:{mouthBank:unknown,calibration?:{canthalClosure?:string},hairVolume?:{angularMatte?:unknown,rearHinge?:unknown}})=>{warmup={canvas,programs:submitStablePortraitPrograms(canvas,manifest.mouthBank,manifest.calibration,manifest.hairVolume)};}:undefined});
    }catch(error){warmup?.programs.dispose();throw error;}
    if(stage&&waitForPrograms){
      try{
        await Promise.all([warmup?.programs.ready(options.signal),bodyProgram?.ready(options.signal)]);
        options.signal?.throwIfAborted();
      }catch(error){warmup?.programs.dispose();token.dispose();throw error;}
    }
    const prepared: QueensPreparedPortrait = Object.freeze({
      archiveBytes,
      dispose() {
        const saved = preparedSources.get(prepared);
        if (!saved) return;
        preparedSources.set(prepared, null);
        try {
          saved.retainedMouth?.materials.release();
        } finally {
          try { saved.warmup?.programs.dispose(); } finally { saved.token.dispose(); }
        }
      },
    });
    const sharedMakeup=matchingBase&&makeup&&reuse?.makeup?{...makeup,bytes:reuse.makeup.bytes}:makeup;
    preparedSources.set(prepared,{bytes,independentCut,token,makeup:sharedMakeup,frontHair,assembledSha256,
      replacement: canvas !== undefined, ...(warmup?{warmup}:{}),...(retainedMouth?{retainedMouth}:{}),
      ...(!retainMaterialCache?{materialCache:{retainMaterialCache,prepareMaterials}}:{})});
    return prepared;
  }
  /** Prepare a single-use replacement, sharing authenticated natural mouth
   * textures while the previous haircut is released. */
  async prepareReplacement(source: QueensPortraitParts, options: Omit<QueensStablePortraitOptions, 'appearance'> = {}): Promise<QueensPreparedPortrait> {
    if(this.#disposed)throw new DOMException('Queen portrait disposed','AbortError');
    const materials=this.#makeup&&!this.#activeStyles.hair&&this.#activeStyles===this.#desiredStyles?
      this.#renderer.retainMouthMaterials?.():undefined;
    const mouth=materials?{materials,selection:this.#activeStyles}:undefined;
    const data=this.#privatePrepared?readPreparedPortrait(this.#privatePrepared):undefined;
    const reuse={makeup:this.#makeup,...(data?{data}:{}),...(mouth?{mouth}:{})};
    try{
      return await QueensStablePortrait.#prepare(source,options,reuse,this.#canvas,this.#materialCache);
    }catch(error){materials?.release();throw error;}
  }
  static async load(canvas: HTMLCanvasElement | OffscreenCanvas, source: QueensPortraitSource, options: QueensStablePortraitOptions = {}): Promise<QueensStablePortrait> {
    validatePortraitOptions(options);
    const {input, independentCut, archiveBytes, preparedBytes, makeup, frontHair: encodedHair,assembledSha256,warmup,retainedMouth,replacement,materialCache} = await portraitSource(source, options);
    let programs=warmup?.canvas===canvas?warmup.programs:undefined;
    const frontHair = deferFrontHair(encodedHair);
    const baseBytes = isPreparedPortrait(input) ? preparedBytes : input as Uint8Array;
    let owned: QueensPreparedPortrait | undefined=replacement?input as QueensPreparedPortrait:undefined;
    let renderer: StablePortraitBackend | undefined,portrait: QueensStablePortrait | undefined;
    try {
      if(warmup&&!programs)warmup.programs.dispose();
      options.signal?.throwIfAborted();
      if(!owned&&isPreparedPortrait(input))owned=retainPreparedPortrait(input);
      let selection: DecodedAppearance={};
      if(options.appearance!==undefined){validateAppearance(options.appearance);selection=selectAppearance(options.appearance,{},makeup,options.signal);}
      const styles=await resolveAppearance(selection);
      const sharedMouth=retainedMouth&&warmup?.canvas===canvas&&!selection.hair&&
        usesSameEmbeddedMouth(await resolveAppearance(retainedMouth.selection),styles)?retainedMouth.materials.lease:undefined;
      if(!sharedMouth)retainedMouth?.materials.release();
      const targets=sharedMouth?makeupTargets(styles):undefined;
      if(targets)for(const group of mouthGroups)targets.delete(group);
      if(styles.length&&(!baseBytes||!assembledSha256))throw new TypeError('Appearance requires a base loaded or prepared through QueensStablePortrait');
      // New sources decode once. Styled loads read the same validated CPU
      // snapshot and supply their material overrides to their own renderer.
      owned??=await preparePortraitSource(baseBytes!,{...options,owned:true,imageDigests:appearanceDigests,
        precomputeEyes:!styles.length,
        onDecoded:(manifest:{mouthBank:unknown,calibration?:{canthalClosure?:string},hairVolume?:{angularMatte?:unknown,rearHinge?:unknown}})=>{
          // A new context must start at native dimensions. On other new
          // canvases the renderer will size it before submitting the links.
          if(initializedCanvases.has(canvas)||canvas.width===768&&canvas.height===768)
            programs??=submitStablePortraitPrograms(canvas,manifest.mouthBank,manifest.calibration,manifest.hairVolume);
        }});
      options.signal?.throwIfAborted();
      const staging=styles.length?await prepareAppearance(baseBytes!,assembledSha256!,owned,styles,independentCut,options.signal,targets):undefined;
      try{
        renderer=await loadStablePortrait(canvas,staging?.prepared??owned,{
          signal:options.signal,frontHair:selection.hair ? undefined : frontHair,programs,mouthResources:sharedMouth,
          alternatePhoto:independentCut||Boolean(selection.hair),
          materials:staging?.materials,
        }) as StablePortraitBackend;
      }finally{staging?.dispose();}
      options.signal?.throwIfAborted();
      initializedCanvases.add(canvas);
      // Fixed playback can keep only the compact archive for occasional changes.
      // Shared stages keep their explicit preparation and cache policy.
      const retainDecoded=options.retainDecodedMaterials??!materialCache;
      portrait=new QueensStablePortrait(renderer,canvas,baseBytes,independentCut,archiveBytes,makeup,frontHair,
        retainDecoded?owned:undefined,materialCache);
      const {speechRoundingGain,speechRefinement}=readPreparedPortrait(owned).decoded;
      portrait.#speechRoundingGain=speechRoundingGain;
      portrait.#speechRefinement=speechRefinement;
      if(!retainDecoded)owned.dispose();
      portrait.#assembledSha256=assembledSha256;
      portrait.#activeStyles=selection;portrait.#desiredStyles=selection;portrait.#appearanceInfo=appearanceInfo(styles);
      return portrait;
    } catch(error){if(portrait)portrait.dispose();else{try{renderer?.dispose();}finally{owned?.dispose();frontHair?.dispose();}}throw error;}
    finally{retainedMouth?.materials.release();programs?.dispose();}
  }
  static loadStandalone(canvas: HTMLCanvasElement | OffscreenCanvas, archive: PortraitFile, options: QueensStablePortraitOptions = {}) {
    return this.load(canvas, {standalone: archive}, options);
  }
  /** Prepare the embedded makeup without changing the current portrait or using the GPU. */
  async preloadMakeup(signal?: AbortSignal): Promise<void> {
    if(this.#disposed)throw new DOMException('Queen portrait disposed','AbortError');
    const makeup=this.#makeup,bytes=this.#baseBytes;
    if(!makeup||!bytes||!this.#assembledSha256)return;
    if(!this.#makeupPreload){
      const lifetime=this.#makeupPreloadLifetime.signal;
      const activeSignal=signal?AbortSignal.any([signal,lifetime]):lifetime;
      const request=(async()=>{
        const variants: string[]=[...makeup.looks.jour,...makeup.looks.soir];
        const selections=[...new Set(variants)].map(variant=>readSelectedStyle({variant},makeup,activeSignal));
        const styles=await Promise.all(selections);
        const targets=makeupTargets(styles);
        const temporary=this.#privatePrepared?undefined:await preparePortraitSource(bytes,{
          owned:true,signal:activeSignal,imageDigests:appearanceDigests,prepareMaterials:this.#materialCache?.prepareMaterials,
        });
        try{
          await preloadStylePixels(styles,activeSignal);
          activeSignal.throwIfAborted();
          const base=retainPreparedMakeup(temporary??this.#privatePrepared!,materials=>makeupBaseMaterials(materials,targets));
          return {base,targets};
        }finally{temporary?.dispose();}
      })();
      this.#makeupPreload=request;
      void request.catch(()=>{if(this.#makeupPreload===request)this.#makeupPreload=undefined;});
    }
    await this.#makeupPreload;
  }

  /** Change independent hair/makeup slots without replacing the original .queen.
   * Decode/validate first; commit on the same canvas with pose/composition kept.
   * Concurrent selections are latest-wins. False means a newer request won.
   */
  async setAppearance(update: QueensPortraitAppearance,options: QueensPortraitAppearanceOptions = {}): Promise<boolean> {
    if(this.#disposed)throw new DOMException('Queen portrait disposed','AbortError');
    validateAppearance(update);
    if(!options||Object.keys(options).some(k=>k!=='signal'&&k!=='fadeMs'))throw new TypeError('Unknown appearance option');
    const fadeMs=options.fadeMs??0;
    if(!Number.isFinite(fadeMs)||fadeMs<0||fadeMs>5000)throw new RangeError('Invalid makeup fade duration');
    const baseBytes=this.#baseBytes,baseSha256=this.#assembledSha256;
    let temporaryBase:QueensPreparedPortrait|undefined;
    if(!baseBytes||!baseSha256)throw new TypeError('Appearance requires a base loaded or prepared through QueensStablePortrait');
    options.signal?.throwIfAborted();
    const selection=selectAppearance(update,this.#desiredStyles,this.#makeup,options.signal);
    const serial=++this.#appearanceSerial;
    this.#desiredStyles=selection;
    try {
      const styles=await resolveAppearance(selection);
      if(this.#disposed||serial!==this.#appearanceSerial)return false;
      const active=this.#activeStyles,renderer=this.#renderer;
      let targets: MakeupTargets | undefined;
      if(!selection.hair&&!active.hair&&renderer.canUpdateMakeup&&renderer.updateMakeup){
        const changed=(['mouth','eyes'] as const).filter(slot=>selection[slot]!==active[slot]);
        const affected=await Promise.all(changed.flatMap(slot=>[active[slot],selection[slot]]));
        const dirty=makeupTargets(affected.filter(Boolean));
        if(renderer.canUpdateMakeup(dirty))targets=dirty;
      }
      options.signal?.throwIfAborted();
      if(this.#disposed||serial!==this.#appearanceSerial)return false;
      const warmed=targets&&!this.#privatePrepared&&await this.#makeupPreload?.catch(()=>undefined);
      options.signal?.throwIfAborted();
      if(this.#disposed||serial!==this.#appearanceSerial)return false;
      const cachedBase=warmed&&targets&&[...targets].every(([group,indices])=>
        [...indices.keys()].every(index=>warmed.targets.get(group)?.has(index)))?warmed.base:undefined;
      const basePrepared=this.#privatePrepared??cachedBase??(temporaryBase=await preparePortraitSource(baseBytes,{
        owned:true,signal:options.signal,imageDigests:appearanceDigests,prepareMaterials:this.#materialCache?.prepareMaterials,
      }));
      if(this.#disposed||serial!==this.#appearanceSerial)return false;
      const staging=await prepareAppearance(baseBytes,baseSha256,basePrepared,styles,this.#independentCut,options.signal,targets),data=staging.data;
      try {
      const result=this.#appearanceQueue.then(async()=>{
        options.signal?.throwIfAborted();if(this.#disposed||serial!==this.#appearanceSerial)return false;
        const previous=this.#renderer,current=()=>!this.#disposed&&serial===this.#appearanceSerial;
        let candidate: StablePortraitBackend | undefined,detached=false,transferred=false,committed=false;
        let compositionRevision=this.#compositionRevision;
        if(targets&&previous.updateMakeup){
          let updated=false;
          let restore: Awaited<ReturnType<typeof prepareAppearance>> | undefined;
          const prepareRestore=async()=>prepareAppearance(baseBytes,baseSha256,basePrepared,
            await resolveAppearance(active),this.#independentCut,undefined,targets);
          try{
            if(targets.size){
              if(fadeMs>0){
                restore=await prepareRestore();
                const interpolate=makeupInterpolation(data.decoded,restore.materials,staging.materials,targets);
                const started=performance.now();
                for(;;){
                  options.signal?.throwIfAborted();if(!current())return false;
                  const progress=(performance.now()-started)/fadeMs;
                  if(progress>=1)break;
                  previous.updateMakeup(interpolate(progress*progress*(3-2*progress)),targets);
                  previous.render();
                  await new Promise<void>(resolve=>setTimeout(resolve,1000/30));
                }
              }
              previous.updateMakeup(staging.materials,targets);
              previous.render();
            }
            options.signal?.throwIfAborted();if(!current())return false;
            if(compositionRevision!==this.#compositionRevision){
              this.#desiredStyles=this.#activeStyles;
              return false;
            }
            this.#activeStyles=selection;this.#appearanceInfo=appearanceInfo(styles);
            updated=true;
            return true;
          }finally{
            try{
              if(!updated&&!this.#disposed&&targets.size){
                restore??=await prepareRestore();
                if(!this.#disposed){previous.updateMakeup(restore.materials,targets);previous.render();}
              }
            }finally{restore?.dispose();}
          }
        }
        try {
          candidate=await loadStablePortrait(this.#canvas,staging.prepared,{
            signal:options.signal,frontHair:selection.hair ? undefined : this.#frontHair,
            alternatePhoto:this.#independentCut||Boolean(selection.hair),materials:staging.materials,
          }) as StablePortraitBackend;
          options.signal?.throwIfAborted();if(!current())return false;
          candidate.resize(...this.#size);candidate.setControls(this.#appliedControls);
          compositionRevision=this.#compositionRevision;
          const sameHair=(this.#activeStyles.hair??null)===(selection.hair??null);
          transferred=sameHair&&previous.transferCompositionTo?.(candidate)===true;
          if(!transferred){
            detached=true;
            previous.setComposition(undefined);
            options.signal?.throwIfAborted();if(!current())return false;
            candidate.setComposition(this.#composition);
          }
          // View-owned factories/draws can abort, dispose or request another
          // style synchronously. Recheck ownership after each callback.
          options.signal?.throwIfAborted();if(!current())return false;
          const drawnDiadem=this.#diadem;
          if(sameHair&&drawnDiadem)this.#bindDiadem(candidate);
          candidate.render();
          options.signal?.throwIfAborted();if(!current())return false;
          if(compositionRevision!==this.#compositionRevision){
            this.#desiredStyles=this.#activeStyles;
            return false;
          }
          // Commit the appearance with its renderer before releasing the old GPU
          // data. A cleanup failure must not leave metadata/partial updates on
          // the retired textures after the new frame is already visible.
          if(sameHair&&drawnDiadem!==this.#diadem)this.#bindDiadem(candidate);
          this.#renderer=candidate;candidate=undefined;committed=true;
          this.#activeStyles=selection;this.#appearanceInfo=appearanceInfo(styles);
          if(!sameHair)this.#releaseDiadem();
          previous.dispose();return true;
        }finally{
          if(!committed){
            const sameComposition=compositionRevision===this.#compositionRevision;
            let restored=false;
            try{
              if(transferred&&sameComposition&&!this.#disposed)restored=candidate?.transferCompositionTo?.(previous)===true;
            }finally{
              try{candidate?.dispose();}finally{
                if(!this.#disposed){
                  if(compositionRevision===this.#compositionRevision&&(detached||transferred)&&!restored){
                    previous.setComposition(this.#composition);
                  }
                  previous.resize(...this.#size);previous.render();
                }
              }
            }
          }
        }
      });
      this.#appearanceQueue=result.then(()=>{},()=>{});return await result;
      }finally{staging.dispose();}
    }catch(error){if(serial===this.#appearanceSerial)this.#desiredStyles=this.#activeStyles;throw error;}
    finally{temporaryBase?.dispose();}
  }
  get appearance(): readonly QueensPortraitStyleInfo[] { return this.#appearanceInfo.map(s=>({...s})); }
  /** Set an independent low-level pose. A successful call clears the stored
   * engine head/speech inputs, so the next semantic setter starts from rest.
   */
  setControls(controls: QueensStablePortraitControls): number {
    const result=this.#renderer.setControls(controls);
    this.#appliedControls={...controls};
    this.#headMotion.fill(0);copyQueensSpeechPose(this.#speechPose,QUEENS_REST_SPEECH_POSE);this.#semanticControls=false;
    return result;
  }
  /** Replace the 19-channel motion vector while retaining
   * the current speech pose. Angles and expression extremes are bounded to
   * this renderer's supported domain, before evaluation.
   */
  setHeadMotionState(values: ArrayLike<number>): void {
    if(values.length!==QUEENS_HEAD_MOTION_CHANNEL_COUNT)throw new RangeError(`Queens head motion state must contain ${String(QUEENS_HEAD_MOTION_CHANNEL_COUNT)} channels`);
    const next=this.#nextHead;
    for(let i=0;i<next.length;i++){const value=Number(values[i]);next[i]=Number.isFinite(value)?value:0;}
    const applied=composeStablePortraitControls(next,this.#speechPose,this.#renderer.angularLimits,this.#renderer.independentHeadAxes,this.#renderer.preserveSpeechSmile,this.#controls,this.#articulation,this.#smileHead,this.#smileGains);this.#renderer.setControls(applied);this.#appliedControls={...applied};
    this.#headMotion.set(next);this.#semanticControls=true;
  }
  /** Set an articulation pose. Inputs are
   * copied; the speech engine may safely reuse its mutable pose storage.
   */
  setSpeechPose(pose: Readonly<QueensSpeechPose>): void {
    const next=this.#nextSpeech;readQueensSpeechPoseInto(next,pose);
    shapeStableSpeechPose(next,this.#speechRoundingGain,this.#speechRefinement);
    const applied=composeStablePortraitControls(this.#headMotion,next,this.#renderer.angularLimits,this.#renderer.independentHeadAxes,this.#renderer.preserveSpeechSmile,this.#controls,this.#articulation,this.#smileHead,this.#smileGains);this.#renderer.setControls(applied);this.#appliedControls={...applied};
    copyQueensSpeechPose(this.#speechPose,next);this.#semanticControls=true;
  }
  render(): void {this.#renderer.render();}
  #bindDiadem(renderer: StablePortraitBackend): void {
    const project=(point: [number,number])=>renderer.projectSurfacePoint(point);
    renderer.setHeadOverlay(this.#diadem ? chartHeight=>{
      const {yaw,pitch,roll=0}=this.#appliedControls;
      // A custom body draw can change the diadem while this frame is in flight.
      const diadem=this.#diadem;
      if(!diadem)return;
      const t=diadem.fadeMs===0?1:Math.min(1,Math.max(0,(performance.now()-diadem.shownAt)/diadem.fadeMs));
      const frame=this.#composition===undefined?undefined:this.#frontHairFrames.get(this.#composition);
      diadem.layer.draw(project,yaw*renderer.angularLimits.yaw,pitch*renderer.angularLimits.pitch,roll*6,
        frame?.height??chartHeight,t*t*(3-2*t),frame?.width,frame?.originX);
    } : undefined);
  }
  #releaseDiadem(): void {
    this.#diadem?.layer.dispose();
    this.#diadem=undefined;
  }
  /** Attach an optional .jewel calibrated for the loaded split portrait and haircut. */
  setDiadem(jewel: QueensDiademJewel | undefined, fadeMs = 0): void {
    if(!Number.isFinite(fadeMs)||fadeMs<0||fadeMs>5000)throw new RangeError('Invalid diadem fade duration');
    if(this.#disposed)throw new DOMException('Queen portrait disposed','AbortError');
    if(this.#diadem?.jewel===jewel)return;
    let layer;
    if(jewel){
      if(this.#activeStyles.hair)
        throw new RangeError('Diadem belongs to another portrait or haircut');
      const data=readPreparedDiadem(jewel,this.#assembledSha256);
      const gl=portraitGL(this.#canvas) as WebGL2RenderingContext | null;
      if(!gl||gl.isContextLost())throw new Error('Portrait renderer is not ready');
      layer=createDiademLayer(gl,data);
    }
    this.#releaseDiadem();
    if(jewel&&layer)this.#diadem={jewel,layer,shownAt:performance.now(),fadeMs};
    this.#bindDiadem(this.#renderer);
  }
  /** Prepare the active cut's shoulder locks before presenting a body frame. */
  async prepareFrontHair(): Promise<void> {
    if (this.#disposed) throw new DOMException('Queen portrait disposed', 'AbortError');
    if (!this.#activeStyles.hair) await this.#frontHair?.load();
  }
  /** Render the active head and its independent shoulder locks on a transparent plate. */
  frontHairComposition(frame: QueensFrontHairFrame): QueensPortraitCompositionFactory {
    const {width,height,originX,rearShoulder}=frame;
    if(![width,height,originX].every(Number.isInteger)||originX<0||originX+768>width||height<=768||
      width>1536||height>1536)throw new RangeError('Invalid front hair chart');
    if(rearShoulder&&(!rearShoulder.every(Number.isFinite)||rearShoulder[0]>=rearShoulder[2]||rearShoulder[2]>=rearShoulder[4]))
      throw new RangeError('Invalid rear shoulder contour');
    const chart={width,height,originX,...(rearShoulder?{rearShoulder:[...rearShoulder] as typeof rearShoulder}:{})};
    const factory: QueensPortraitCompositionFactory=gl=>createFrontHairComposition(gl,chart,
      (point: readonly [number,number], layer: 'front'|'rear')=>this.projectHairPoint(point,layer),()=>{
        const {yaw,pitch,roll=0}=this.#appliedControls;
        const limits=this.#renderer.angularLimits;
        return {yaw:yaw*limits.yaw,pitch:pitch*limits.pitch,roll:roll*6};
      });
    this.#frontHairFrames.set(factory,chart);
    return factory;
  }
  setComposition(factory: QueensPortraitCompositionFactory | undefined): void {
    this.#compositionRevision++;
    if (factory===undefined) this.#frontHair?.clear();
    this.#renderer.setComposition(factory);
    this.#composition=factory;
  }
  /** Normalized projection on the rendered head, excluding facial expressions. */
  projectHeadPoint(point: readonly [number, number]): readonly [number, number] {
    if ([point[0], point[1]].some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new RangeError('Invalid portrait attachment point');
    const result = this.#renderer.projectHeadPoint([point[0] * 768, point[1] * 768]);
    const [x, y] = result;
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Invalid portrait attachment projection');
    return [x / 768, y / 768];
  }
  /** Hair attachment on the current front surface or independent rear volume. */
  projectHairPoint(point: readonly [number, number], layer: 'front' | 'rear' = 'front'): readonly [number, number] {
    if (this.#disposed) throw new DOMException('Portrait disposed', 'AbortError');
    if (point.length !== 2 || point.some(v => !Number.isFinite(v) || v < 0 || v > 1) || !['front','rear'].includes(layer)) throw new RangeError('Invalid hair attachment');
    const [x,y] = this.#renderer.projectHairPoint([point[0]*768,point[1]*768],layer);
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Invalid hair projection');
    return [x/768,y/768];
  }
  /** Surface attachment including jaw articulation; experimental neck junctions. */
  projectSurfacePoint(point: readonly [number, number]): readonly [number, number] {
    if (this.#disposed) throw new DOMException('Portrait disposed', 'AbortError');
    if (point.length !== 2 || point.some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new RangeError('Invalid portrait surface point');
    const result = this.#renderer.projectSurfacePoint([point[0] * 768, point[1] * 768]);
    const [x, y] = result;
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Invalid surface projection');
    return [x / 768, y / 768];
  }
  resize(width: number,height: number): void {this.#renderer.resize(width,height);this.#size=[width,height];}
  dispose(): void {
    if(this.#disposed)return;
    this.#disposed=true;this.#appearanceSerial++;
    this.#makeupPreloadLifetime.abort();
    void this.#makeupPreload?.then(({base})=>base.dispose(),()=>{});
    this.#makeupPreload=undefined;
    try{this.#renderer.dispose();}finally{this.#releaseDiadem();this.#frontHair?.dispose();this.#frontHair=undefined;this.#privatePrepared?.dispose();this.#baseBytes=undefined;this.#makeup=undefined;this.#desiredStyles={};this.#activeStyles={};this.#appearanceInfo=[];}
  }
  get diagnostics(): QueensStablePortraitDiagnostics {
    return {diagnostic:true,productionAccepted:false,visualAccepted:false,controlUnits:'calibrated-angle-fractions',requestedDegreesPerUnit:this.#renderer.angularLimits,controlDomain:this.#renderer.independentHeadAxes?'max(abs(yaw),abs(pitch))<=1':'abs(yaw)+abs(pitch)<=1',localMouth:this.#renderer.mouthDiagnostics,motion:this.#renderer.motionDiagnostics,simultaneousExpressions:true,speechBasisChannels:['opening','width'],speechArticulation:this.#semanticControls?composeStableSpeechArticulation(this.#headMotion,this.#speechPose):null,archiveBytes:this.#archiveBytes,gpuTextureBytes:this.#renderer.stats.gpuTextureBytes+(this.#diadem?.layer.bytes??0),state:this.#renderer.state};
  }
}
