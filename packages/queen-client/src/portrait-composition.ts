export type QueensNeckSkinContact = Readonly<Partial<Record<'left' | 'right',
  readonly [rimOffset: number, donorDepth: number, depth: number, donorInset: number, yawStart?: number]>>>;

/** A composition is owned by the current portrait lease, on its existing context.
 * The texture is premultiplied RGBA with a bottom-left origin. It is borrowed for
 * draw() only; a composition must never delete or retain it across resizes.
 * The engine owns cadence, the portrait target, speech and context loss. */
export interface QueensPortraitCompositionFrame {
  /** The head uses the photographs of a separate haircut. */
  readonly alternatePhoto?: boolean;
  /** Calibration authored for the active haircut's own photograph. */
  readonly neckSkinContact?: QueensNeckSkinContact;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly time: number;
  /** Calibrated head angles in degrees for this draw. */
  readonly pose?: Readonly<{yaw: number; pitch: number; roll: number}>;
  /** Body-space locks of the selected .hair. A body draw requests them on first
   * access and gets a new frame when ready. Borrowed premultiplied RGBA. */
  readonly frontHair?: readonly QueensFrontHairLayer[];
}
export interface QueensFrontHairLayer {
  readonly id: string;
  readonly rect: readonly [number, number, number, number];
  readonly contact: readonly [number, number];
  readonly pixels: Uint8Array;
}
export interface QueensPortraitComposition {
  readonly width: number;
  readonly height: number;
  readonly portraitSize: number;
  /** Live bytes of textures owned by this composition; exclude the borrowed portrait target. */
  readonly gpuTextureBytes?: number;
  draw(frame: QueensPortraitCompositionFrame): void;
  dispose(): void;
}
export type QueensPortraitCompositionFactory = (gl: WebGL2RenderingContext) => QueensPortraitComposition;


/** A native-pixel upper portrait with extra room for hair outside the head chart. */
export interface QueensFrontHairFrame {
  readonly width: number;
  readonly height: number;
  readonly originX: number;
  /** Inside, bend and outside points of the foreground shoulder in native head pixels. */
  readonly rearShoulder?: readonly [innerX: number, innerY: number, bendX: number, bendY: number, outerX: number, outerY: number];
}
