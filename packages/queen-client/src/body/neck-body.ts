import type { QueensNeckSkinContact, QueensPortraitCompositionFactory, QueensPortraitCompositionFrame } from '../portrait-composition.js';
import type { QueensPortraitParts } from '../head/queens-stable-portrait.js';
import { readBodyJunction, prepareBodyJunction } from './body-junction.mjs';
import { createNeckBodyComposition } from './neck-body-composition.mjs';
import { readStableSource } from '../head/stable-appearance/source.mjs';
import { readSplitBodyFoundation } from '../head/stable-appearance/portrait-parts.mjs';
import { decodeBodyGarment, applyGarmentSkinMask } from './body-garment.mjs';

type BodySource = string | URL | ArrayBuffer | ArrayBufferView;
export interface QueensBodyLoadOptions {
  readonly signal?: AbortSignal;
  /** Encoded byte budget per file; defaults to the shared Queen archive limit. */
  readonly maxBytes?: number;
}
type FoundationData = {baseSha256: string; manifest: any; materials: any; jawline: number[][]};
type PreparedNeckBody = Awaited<ReturnType<typeof prepareBodyJunction>> & {jawline?: number[][]};
const foundations = new WeakMap<QueensBodyFoundation, FoundationData>();
/** Shared CPU foundation from one exact .queen. Reuse across outfit choices. */
export class QueensBodyFoundation {
  private constructor(data: FoundationData) { foundations.set(this,data); }
  static async load(source: QueensPortraitParts, options: QueensBodyLoadOptions = {},
    prepare = prepareBodyJunction): Promise<QueensBodyFoundation> {
    const {foundation, jawline, queenSha256} = await readSplitBodyFoundation(source, options);
    const prepared = await prepare({...foundation, bytes: 0}, options);
    options.signal?.throwIfAborted();
    return new QueensBodyFoundation({baseSha256:queenSha256,manifest:prepared.manifest,materials:prepared.materials,jawline});
  }
  get baseSha256(): string { return foundations.get(this)!.baseSha256; }
}

export interface QueensNeckBodyOptions {
  readonly baseSha256: string;
  readonly signal?: AbortSignal;
}
export interface QueensNeckBodyPose {
  /** Actual head angles in degrees, matching the current portrait frame. */
  readonly yaw?: number;
  /** Calibrated maximum absolute yaw in degrees. Defaults to 16. */
  readonly yawLimit?: number;
  readonly pitch?: number;
  readonly roll?: number;
  readonly bodyLift?: number;
  /** Set false for a still pose or a scrubber that must present a pose immediately. */
  readonly animateHair?: boolean;
}
export interface QueensNeckBodyBinding {
  readonly projectSurfacePoint: (point: readonly [number, number]) => readonly [number, number];
  /** Show the corrected photo in its square frame or extend it with the body. Defaults to body. */
  readonly framing?: 'portrait' | 'body';
  /** Backing resolution for the square portrait, in device pixels. Defaults to 768. */
  readonly readPortraitSize?: () => number;
  /** Compatibility with historical foundations carrying hair ribbons.
   * Current hair-independent foundations do not require this projection. */
  readonly projectHairPoint?: (point: readonly [number, number], layer: 'front' | 'rear') => readonly [number, number];
  readonly readPose?: (frame: QueensPortraitCompositionFrame) => QueensNeckBodyPose | undefined;
  /** Image sides where the selected haircut passes behind the shoulders. */
  readonly rearShoulders?: readonly ('left' | 'right')[];
  /** Local repairs in native portrait pixels. */
  readonly junctionPatches?: {
    /** Ellipses given as center and radii. */
    readonly shadow?: readonly [number, number, number, number];
    readonly fiber?: readonly [number, number, number, number];
    /** Keeps the active portrait over a local overlap with the neck plate. */
    readonly overlap?: readonly [number, number, number, number];
    /** Smooth illumination lift on the right upper neck, below the jaw. */
    readonly upperNeckTone?: readonly [number, number, number, number];
    /** Local material correction at the right edge of the neck. */
    readonly rightNeckRim?: 'bare-skin' | 'bare-skin-handoff' | 'shirt-facing' | 'shirt-facing-handoff';
    /** Contact and coverage adjustments for one matching garment archive. */
    readonly garmentFit?: {
      readonly id: string;
      /** Keep the photographed strands in front of this garment at the lock join. */
      readonly foregroundOverlap?: readonly [x: number, y: number, rx: number, ry: number];
      /** Let the collar cover visible skin while retaining the foreground fibres. */
      readonly coverSkinUnderForeground?: boolean;
      /** Let the front cloth cover the selected rear hair sides. */
      readonly coverRearHair?: boolean;
      readonly followNeckOutline?: boolean;
      /** Move the rear fabric with the fitted front edge. */
      readonly moveRearCollar?: boolean;
      /** Preserve active skin when the moving facing is also present in the front photo. */
      readonly preserveSkinUnderFacing?: boolean;
      /** Feather a fringe in the front fabric image, in native pixels. */
      readonly tipTrim?: readonly [x: number, y: number, rx: number, ry: number];
      readonly collarContacts?: readonly {
        readonly fabric: readonly [number, number];
        readonly skin: readonly [number, number];
        readonly rightTurnOnly?: boolean;
      }[];
      /** Ellipse in composed pixels that removes a detached portrait fringe. */
      readonly portraitTrim?: readonly [x: number, y: number, rx: number, ry: number];
    };
    /** Blend a photographic seam below the jaw, or disable a previously configured band. */
    readonly neckShadowBand?: readonly [x: number, y: number, rx: number, ry: number] | false;
    /** Photo region where nearby neck skin replaces a localized mark. */
    readonly neckShadowDetail?: readonly [x: number, y: number, rx: number, ry: number];
    /** Offset from the detail to its photographed skin donor, in native pixels. */
    readonly neckShadowDetailDonor?: readonly [dx: number, dy: number];
    /** Use the local donor to reduce a bright mark tracked in the projected photo. */
    readonly neckShadowDetailReduce?: boolean;
    /** Relight shaded skin without changing the hair or the neck matte. Lift is in 8-bit levels. */
    readonly photoNeckShadowLift?: readonly [x: number, y: number, rx: number, ry: number, lift: number];
    /** Strength of the photographic deformation across the lobe, cheek and lower jaw, by image side. */
    readonly cheekEarJoin?: Readonly<Partial<Record<'left' | 'right',
      readonly [lobe: number, cheek: number, jaw: number]>>>;
    /** Left rim tone region. With a tangent, x/y mark the rim and rx extends inward. */
    readonly leftNeckRim?: readonly [x: number, y: number, rx: number, ry: number];
    /** Downward vector along the left rim where opaque hair borders the neck. */
    readonly leftNeckRimTangent?: readonly [dx: number, dy: number];
    /** Target for the local photo edge in native pixels, with a signed trim limit in posed pixels. */
    readonly photoNeckEdgeTrim?: readonly [x: number, y: number, rx: number, ry: number, maxTrim: number];
    /** Inner edge of a bright strip on the specified image side. Points use native pixels with increasing y. */
    readonly photoNeckRim?: {
      readonly side: 'left' | 'right';
      readonly points: readonly (readonly [x: number, y: number])[];
      /** Distance in pixels from the strip to the skin tone reference. Defaults to 3.5. */
      readonly inset?: number;
    };
    /** Left shoulder skin/hair overlap in composed pixels, given as center and radii. */
    readonly leftShoulderRimTone?: readonly [x: number, y: number, rx: number, ry: number];
    /** Region where the shoulder matte covers rear hair, in composed pixels. */
    readonly leftRearShoulderJoin?: readonly [x: number, y: number, rx: number, ry: number];
    /** Fade the bare body plate into the photo outline on the far left side. */
    readonly leftNeckOutline?: readonly [solidToX: number, featherToX: number, releaseStartY: number, releaseEndY: number];
    /** Follow the right photo edge above the bare shoulder during a right turn. */
    readonly rightNeckOutline?: readonly [solidFromX: number, featherFromX: number, releaseStartY: number, releaseEndY: number];
    /** Set false where the photographic jaw already meets the neck cleanly. */
    readonly fillUnderJaw?: boolean | Readonly<Partial<Record<'left' | 'right', boolean>>>;
    /** Extend the visible upper neck with skin from the selected haircut's photo, or disable the fill. */
    readonly neckSkinContact?: QueensNeckSkinContact | false;
    /** Fraction of the turn after fade onset at which the skin extension reaches full opacity. */
    readonly neckContactFadeEnd?: number;
    /** Fraction of the turn after fade onset at which the pivot finishes. Defaults to the fade end. */
    readonly neckContactPivotEnd?: number;
    /** Easing shared by the fade and pivot. Defaults to cubic. */
    readonly neckContactFadeCurve?: 'cubic' | 'ease-out';
    /** Initial inward pivot angle in degrees, shared or specified by image side. */
    readonly neckContactPivotDegrees?: number | Readonly<Partial<Record<'left' | 'right', number>>>;
    /** Image sides that need a softer, locally shaded blend into photographed hair. */
    readonly neckContactFeather?: readonly ('left' | 'right')[];
    /** Inward distance in posed pixels where a feathered rim reaches full coverage. Defaults to 13. */
    readonly neckContactFeatherWidth?: Readonly<Partial<Record<'left' | 'right', number>>>;
    /** Inset from the photographed rim to the skin strip used at the upper contact, in posed pixels. */
    readonly neckContactRimDonorInset?: Readonly<Partial<Record<'left' | 'right', number>>>;
    /** Image sides whose old cheek rim contains hair colour inside the neck extension. */
    readonly neckContactCleanRim?: readonly ('left' | 'right')[];
    /** Preserve the photographed jaw light where the extension would darken it. */
    readonly neckContactPreserveJaw?: readonly ('left' | 'right')[];
    /** Upper reach in posed pixels, local tone blend, and optional overlap into the old skin edge. */
    readonly neckContactRimFill?: Readonly<Partial<Record<'left' | 'right',
      readonly [reach: number, toneBlend: number, overlap?: number]>>>;
    /** Extra reach behind the cheek in posed pixels, by image side. */
    readonly neckContactUpperReach?: Readonly<Partial<Record<'left' | 'right', number>>>;
    /** Additional outward reach within the short hollow below the jaw, in posed pixels. */
    readonly neckContactNotchReach?: Readonly<Partial<Record<'left' | 'right', number>>>;
    /** Donor brightness at the jaw contact, with an optional falloff in posed pixels. */
    readonly neckContactShadow?: Readonly<Partial<Record<'left' | 'right', number | readonly [gain: number, falloff: number]>>>;
    /** Tone down a bright donor against the adjacent photographed neck shadow. */
    readonly neckContactMatchLight?: boolean;
    /** Sample skin along the posed jaw shadow on the given image sides. */
    readonly neckContactFollowPhoto?: readonly ('left' | 'right')[];
    /** Fraction of the usual lateral neck correction, independent of the jaw and cheek. */
    readonly neckFlankScale?: number;
    /** Fraction of the usual rise under the jaw, between 0.5 and 1. */
    readonly neckContactRise?: number;
    /** Select the photographed collar layering for each calibrated garment. */
    /** Enable fitted wardrobe coverage for every garment or for the listed garment IDs. */
    readonly wardrobeCoverage?: boolean | readonly string[];
    readonly collarFitByGarment?: Readonly<Record<string, 'behind-neck' | 'wrap-neck'>>;
    readonly keepPhotoNeckRim?: boolean;
    readonly bareShoulderHandoff?: readonly [solidX: number, featherX: number, startY: number, endY: number];
    /** Replace the old shoulder rim outside these neck bounds. Mark sides with hair via rearShoulders. */
    readonly shoulderPhotoHandoff?: readonly [left: number, right: number, startY: number, endY: number];
    readonly bareNapeMatch?: readonly [x: number, y: number, rx: number, ry: number];
    readonly bareNapeRim?: readonly [x: number, y: number, rx: number, ry: number];
    readonly bareNapeShadow?: readonly [x: number, y: number, rx: number, ry: number];
    readonly neckTone?: readonly [x: number, y: number, rx: number, ry: number, lift: number, yawBias?: number];
    /** Extra photographic underlap behind each shoulder, in native pixels. */
    readonly rearReach?: readonly [left: number, right: number];
    /** Rear underlap specific to the bare shoulder composition. */
    readonly bareRearReach?: readonly [left: number, right: number];
    /** First row of the photographic rear underlap, by side, for bare shoulders. */
    readonly bareRearStart?: readonly [left: number, right: number];
    /** Continue the V03 photographic locks behind the fitted shoulder edge. */
    readonly rearShoulderUnderlap?: boolean;
    /** Outward strand slope within the rear underlap, by shoulder. */
    readonly rearFlow?: readonly [left: number, right: number];
    /** Photo-registered skin and collar measurements for exposed sides. */
    readonly exposedNeck?: {
      /** If set, apply these measurements only to this garment. */
      readonly garmentId?: string;
      readonly center: number;
      readonly skinInsets: readonly [left: number, right: number];
      readonly collarClearance: readonly [left: number, right: number];
    };
    /** Center of the active portrait’s photographed upper neck, in native pixels. */
    readonly photographedNeck?: readonly [x: number, y: number];
    /** Upper and lower bounds of the rear hair's shoulder contact, in native pixels. */
    readonly rearJoinY?: readonly [start: number, end: number];
    /** Local colour calibration of the common shoulder plate, in native pixels and 8-bit light. */
    readonly shoulderTone?: readonly [x: number, y: number, rx: number, ry: number, lift: number];
    /** Let the front collar cover skin identified in the active photograph. */
    readonly coverCollarSkin?: boolean;
    /** Garment whose rear collar covers photographed rear hair while remaining behind the neck. */
    readonly rearCollarOverHairFor?: string | readonly string[];
    /** Local vertical registration of the clavicle texture, in native pixels below the neck overlap. */
    readonly clavicleLift?: readonly [x: number, y: number, rx: number, ry: number, lift: number];
    readonly frontLockTrim?: readonly [number, number, number, number];
    /** Shoulders where a fitted garment can cover skin outside the shared guide. */
    readonly garmentShoulders?: readonly ('left' | 'right')[];
    /** Inner edge of a foreground lock on the left at native rows 640 and 768. */
    readonly garmentFrontRim?: readonly [topX: number, bottomX: number];
    /** Outer garment extents and lifts in the unposed chart, in native pixels. */
    readonly garmentShoulderLift?: readonly [leftEnd: number, leftLift: number, rightStart: number, rightLift: number];
    /** Left shoulder extent and four Bézier heights in the unposed skin chart. */
    readonly leftShoulder?: readonly [width: number, outer: number, outerControl: number, innerControl: number, inner: number];
    /** Register the bare left shoulder to photographed contour rows in native pixels. */
    readonly bareLeftShoulderProfile?: readonly (readonly [y: number, sourceX: number, targetX: number])[];
    /** Reclassify skin at the garment and blend the left neck into the foundation. */
    readonly skinRecovery?: readonly [solidX: number, featherX: number, startY: number, endY: number];
  };
  readonly readWireframe?: () => boolean;
  /** Diagnostic visibility mask for auditing small detached garment regions. */
  readonly readGarmentMask?: () => boolean;
  readonly readLightingEnabled?: () => boolean;
  /** Optional accessory plates in native body pixels, above and behind skin. */
  readonly drawJewels?: (frame: {
    size: readonly [number, number];
    pose: QueensNeckBodyPose;
    projectNeck: (point: readonly [number, number]) => readonly [number, number];
    /** Identity of the fitted garment, for necklace contact at the collar. */
    garmentId?: string;
    photographicEarOcclusion?: boolean;
    photographicNeckOcclusion?: boolean;
    splitNeckPlates?: boolean;
    projectEarHair?: (point: readonly [number, number]) => readonly [number, number];
  }) => {
    readonly front: OffscreenCanvas | null;
    readonly back: OffscreenCanvas | null;
    readonly neckRect?: readonly [number, number, number, number];
    /** Native bounds of the rear plate. Defaults to neckRect for shared bounds. */
    readonly rearNeckRect?: readonly [number, number, number, number];
    readonly neckHairMasked?: boolean;
    readonly neckHairMask?: boolean;
    readonly ears?: OffscreenCanvas | null;
    readonly earPatches?: readonly (readonly [number, number, number, number] | null)[];
    readonly earHairMask?: boolean;
  } | null;
}

/** Experimental local neck/collar package. Does not replace a full body rig. */
export class QueensNeckBody {
  readonly #body: PreparedNeckBody;
  private constructor(body: PreparedNeckBody, private readonly framedOnly = false) { this.#body = body; }
  /** Prepare the square portrait junction without decoding body or wardrobe pixels. */
  static async framedFromQueen(source: QueensPortraitParts, options: QueensBodyLoadOptions = {}): Promise<QueensNeckBody> {
    const foundation = await QueensBodyFoundation.load(source, options, async decoded => ({
      ...decoded,
      materials: Object.fromEntries(Object.entries<{rect: number[]}>(decoded.images).map(([name, image]) => [name, {rect: image.rect}])),
    }));
    const framed = await QueensNeckBody.fromFoundation(foundation, null, options);
    return new QueensNeckBody(framed.#body, true);
  }
  /** Omit the garment for the bare neck and shoulders embedded in the .queen. */
  static async fromFoundation(foundation: QueensBodyFoundation, garment?: BodySource | null, options: QueensBodyLoadOptions = {}): Promise<QueensNeckBody> {
    const common=foundations.get(foundation);if(!common)throw new TypeError('Prepared body foundation required');
    let outfit: any;
    if(garment!==undefined&&garment!==null){const bytes=await readStableSource(garment,options);outfit=await prepareBodyJunction(await decodeBodyGarment(bytes,{...options,baseSha256:common.baseSha256}),options);}
    const d=common.manifest,front=outfit?.materials.front,rear=outfit?.materials.rear;
    for(const image of [front,rear]){
      if(image&&(image.rect[0]+image.rect[2]>d.size[0]||image.rect[1]+image.rect[3]>d.size[1]))throw new RangeError('Garment exceeds its body foundation');
    }
    const transparent={rect:[0,640,1,1],pixels:new Uint8Array(4)};
    const neck=outfit?applyGarmentSkinMask(common.materials.neck,outfit.materials.skinMask):common.materials.neck;
    const manifest={...d,version:3,baseSha256:common.baseSha256,id:outfit?.manifest.id??d.id+'-bare',reviewState:outfit?.manifest.reviewState??'draft',hair:d.hair??[],garment:outfit?.manifest.garment??null,lighting:{...d.lighting,contact:outfit?.manifest.contact??d.lighting.contact}};
    options.signal?.throwIfAborted();
    return new QueensNeckBody({manifest,materials:{...common.materials,neck,base:transparent,front:front??transparent,...(rear?{rear}:{})},bytes:outfit?.bytes??0,jawline:common.jawline});
  }
  static async fromQueen(source: QueensPortraitParts, garment?: BodySource | null, options: QueensBodyLoadOptions = {}): Promise<QueensNeckBody> {
    return QueensNeckBody.fromFoundation(await QueensBodyFoundation.load(source,options),garment,options);
  }
  static async load(source: string | URL | ArrayBuffer | ArrayBufferView, options: QueensNeckBodyOptions): Promise<QueensNeckBody> {
    if (!options || !/^[a-f0-9]{64}$/u.test(options.baseSha256)) throw new TypeError('An exact base .queen digest is required');
    const decoded = await readBodyJunction(source, options);
    const body = await prepareBodyJunction(decoded, options);
    options.signal?.throwIfAborted();
    return new QueensNeckBody(body);
  }
  get info(): Readonly<{ id: string; bytes: number; baseSha256: string; reviewState: string; vertices: number; triangles: number; hairRibbons: number; garmentVertices: number; garmentTriangles: number; volumetricNeck: boolean }> {
    const garment = this.#body.manifest.garment;
    return Object.freeze({ id: this.#body.manifest.id, bytes: this.#body.bytes, baseSha256: this.#body.manifest.baseSha256, reviewState: this.#body.manifest.reviewState, vertices: this.#body.manifest.rig.rows*this.#body.manifest.rig.columns, triangles: (this.#body.manifest.rig.rows-1)*(this.#body.manifest.rig.columns-1)*2, hairRibbons: this.#body.manifest.hair?.length??0, garmentVertices: garment ? garment.rows*garment.columns : 0, garmentTriangles: garment ? (garment.rows-1)*(garment.columns-1)*2 : 0, volumetricNeck: this.#body.manifest.version === 3 });
  }
  /** Head-only diagnostic using the identical render target and sampling path. */
  createReferenceComposition(binding: QueensNeckBodyBinding): QueensPortraitCompositionFactory {
    if (this.framedOnly) throw new Error('Reference body composition requires decoded body materials');
    return createNeckBodyComposition(this.#body, { ...binding, framing: 'body', headOnly: true }) as QueensPortraitCompositionFactory;
  }
  createComposition(binding: QueensNeckBodyBinding): QueensPortraitCompositionFactory {
    if (this.framedOnly && binding.framing !== 'portrait') throw new Error('A framed Queen body requires portrait framing');
    return createNeckBodyComposition(this.#body, binding) as QueensPortraitCompositionFactory;
  }
}
