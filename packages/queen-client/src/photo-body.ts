import {createPhotoBodyRenderer as createRenderer} from './body/photo-body-motion.mjs';
import {samplePhotoBodyPresence as samplePresence} from './body/photo-body-presence.mjs';
import {fitPhotoNeck as fitNeck, samplePhotoNeck as sampleNeck} from './body/photo-body-neck.mjs';

type Pair = readonly [number, number];
type Triple = readonly [number, number, number];
type NeckDisplacement = [number, number, number, number, number, number];
type NeckSample = readonly (readonly Pair[])[];
type Pin = readonly [x: number, y: number, radiusX: number, radiusY: number];

export interface QueensPhotoBodyArm {
  readonly shoulder: Pair;
  readonly elbow: Pair;
  readonly wrist: Pair;
  readonly boundary: readonly Pair[];
  readonly sections?: readonly Triple[];
  readonly end?: number;
}

/** Joint coordinates and contact regions in pixels of the supplied photograph. */
export interface QueensPhotoBodyProfile {
  readonly id?: string;
  readonly size: Pair;
  readonly center: number;
  readonly arms: readonly [QueensPhotoBodyArm, QueensPhotoBodyArm];
  readonly maxDegrees: number;
  readonly collarY?: number;
  readonly gridStep?: number;
  readonly armGain?: Pair;
  readonly projection?: {readonly distance: number; readonly center: Pair};
  readonly contact?: {readonly fixedBelow?: Pair; readonly pins?: readonly Pin[]};
}

export interface QueensPhotoBodyPose {
  readonly left?: number;
  readonly right?: number;
  readonly shoulders?: Pair;
  readonly wrists?: Pair;
  readonly rolls?: Pair;
  readonly lifts?: Pair;
  readonly elbowDrift?: Pair;
  readonly trunk?: Triple;
  readonly breath?: number;
  readonly balance?: number;
  readonly neck?: Triple | Readonly<NeckDisplacement>;
  /** Make the projected neck override torso motion inside the overlap. */
  readonly anchorNeck?: boolean;
}

export interface QueensPhotoBodyRendererOptions {
  readonly preserveDrawingBuffer?: boolean;
  readonly lightAnchors?: readonly [TexImageSource, TexImageSource];
  readonly overscan?: number;
  readonly topInset?: number;
  /** A multiplier from 0 to 1, sampled once at each vertex when the mesh is created. */
  readonly additionalMobility?: (x: number, y: number) => number;
}

export interface QueensPhotoBodyRenderer {
  draw(pose?: QueensPhotoBodyPose): void;
  dispose(): void;
}

export type QueensPhotoBodyPresence = Required<Omit<QueensPhotoBodyPose, 'neck' | 'anchorNeck'>> & {
  readonly blink: number;
  readonly look: Triple;
};

/** Draws a textured mesh into a dedicated WebGL2 canvas. The caller owns its frame loop. */
export const createPhotoBodyRenderer: (
  canvas: HTMLCanvasElement, profile: QueensPhotoBodyProfile, photograph: TexImageSource,
  options?: QueensPhotoBodyRendererOptions,
) => QueensPhotoBodyRenderer = createRenderer;

/** Samples a deterministic, seeded idle movement at the requested time in seconds. */
export const samplePhotoBodyPresence: (
  seconds: number, posture?: string, maximum?: boolean, seed?: number, sharedBreath?: number,
) => QueensPhotoBodyPresence = samplePresence;

/** Read the six points around the neck overlap from the current head projection. */
export const samplePhotoNeck: (project: (point: Pair) => Pair) => NeckSample = sampleNeck;

/** Convert the projected neck displacement into pixels of the body chart. */
export const fitPhotoNeck: (
  rest: NeckSample, current: NeckSample, chartSize?: number, result?: NeckDisplacement,
) => NeckDisplacement = fitNeck;
