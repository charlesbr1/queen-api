import { sampleJawInterval } from './jaw-interpolation.js';
import {
  assertFiniteLipTimeline,
  type FiniteLipTimeline,
} from "./finite-lip-timeline.js";
import {
  QUEENS_SPEECH_MORPHOLOGY,
  QUEENS_SPEECH_ARTICULATORS,
  blendQueensMouthTowardNeutral,
  writeQueensRestSpeechPose,
  finishQueensTimelinePose,
  assertQueensSpeechPose,
  type QueensSpeechPose,
} from "./speech-pose.js";
import {
  assertQueensMouthGateTransitions,
  QUEENS_MOUTH_GATE_TRANSITION_STRIDE,
  queensMouthGateGainAt,
  type QueensMouthGateTransitions,
} from "./pcm-mouth-gate.js";
import {
  sampleQueensPauseLinkedBlinkInto,
  type MutableQueensPauseLinkedBlinkSample,
} from "./pause-linked-blink.js";
import { applyQueensVisemeCorrectionInPlace } from "./viseme-correction.js";
import {
  assertQueensVisemeCueTrack,
  QUEENS_VISEME_CUE_STRIDE,
  sampleQueensBilabialClosure,
  type MutableQueensVisemeCueSample,
  type QueensVisemeCueTrack,
} from "./viseme-cue-track.js";
import {
  QUEENS_SPEECH_SAMPLE_RATE_HZ,
  speechSampleTime,
  type SpeechSampleTime,
} from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";

/** Explicit timeline lead; unannotated poses follow the audio clock. */
export function queensTimelinePoseLeadSamples(
  timeline: FiniteLipTimeline,
): number {
  return timeline.presentationLeadSamples ?? 0;
}

export interface QueensLipPresentationOptions {
  readonly poseLeadMilliseconds?: number;
}

export interface MutableQueensPauseBlinkPresentationSample {
  value: number;
  startMediaTimeSeconds: number | null;
}

/** Data-only activation contract kept independent from renderer transport. */
export interface CompactLipTimelineAnchor {
  readonly mediaTimeSeconds: number;
  readonly startSample: SpeechSampleTime;
  /** Start partway through this timeline while preserving its original sample origin. */
  readonly offsetSamples?: SpeechSampleTime;
  readonly releaseStartSample?: SpeechSampleTime;
  readonly mouthGateTransitions?: QueensMouthGateTransitions;
  readonly visemeCueTrack?: QueensVisemeCueTrack;
  readonly neutralAtSample?: SpeechSampleTime;
}

export type QueensLipPresentationState = "idle" | "staged" | "active";

export type CompactLipTimelineActivation = "activated" | "reanchored";

export type CompactLipTimelineCancellation = "staged" | "active" | "absent";

/**
 * Renderer-owned, allocation-free presentation of a prepared lip timeline.
 *
 * Preparation completes before playback and transfers one uniform-grid timeline.
 * Every draw samples it directly from the absolute audio clock, so transport
 * jitter and render cadence cannot accelerate speech. A detected audible
 * boundary is authoritative and bypasses interpolation to exact neutral.
 */
export class QueensLipPresentation {
  private readonly poseLeadOverrideSamples: number | null;
  private readonly canQueueSecondTimeline: boolean;
  private currentPoseLeadSamples = 0;
  private nextPresentation: QueensLipPresentation | null = null;

  private activeGeneration = -1;
  private anchorMediaTimeSeconds = 0;
  private anchorStartSample = 0 as SpeechSampleTime;
  private generationStartSample = 0 as SpeechSampleTime;
  private neutralAtSample: SpeechSampleTime | null = null;
  private releaseStartSample: SpeechSampleTime | null = null;
  private mouthGateTransitions: QueensMouthGateTransitions | null = null;
  private visemeCueTrack: QueensVisemeCueTrack | null = null;
  private readonly visemeSample: MutableQueensVisemeCueSample = {
    classId: 0,
    envelope: 0,
    strength: 0,
    confidence: 0,
  };
  private readonly pauseBlinkSourceSample: MutableQueensPauseLinkedBlinkSample = {
    value: 0,
    startSample: null,
  };
  private readonly pauseBlinkValueSample: MutableQueensPauseBlinkPresentationSample = {
    value: 0,
    startMediaTimeSeconds: null,
  };
  private state: QueensLipPresentationState = "idle";
  private latestAcceptedGeneration = -1;
  private compactStageId: string | null = null;
  private compactGeneration = -1;
  private compactTimeline: FiniteLipTimeline | null = null;

  constructor({
    poseLeadMilliseconds,
  }: QueensLipPresentationOptions = {}, canQueueSecondTimeline = true) {
    this.canQueueSecondTimeline = canQueueSecondTimeline;
    if (poseLeadMilliseconds === undefined) {
      this.poseLeadOverrideSamples = null;
      return;
    }
    if (
      !Number.isFinite(poseLeadMilliseconds) ||
      poseLeadMilliseconds < 0
    ) {
      throw new RangeError(
        "pose lead must be a finite non-negative duration",
      );
    }
    const poseLeadSamples = Math.round(
      poseLeadMilliseconds * QUEENS_SPEECH_SAMPLE_RATE_HZ / 1_000,
    );
    if (!Number.isSafeInteger(poseLeadSamples)) {
      throw new RangeError("pose lead exceeds the exact speech clock");
    }
    this.poseLeadOverrideSamples = poseLeadSamples;
    this.currentPoseLeadSamples = poseLeadSamples;
  }

  get isActive(): boolean {
    return this.state === "active" || this.nextPresentation?.isActive === true;
  }

  private get isResident(): boolean {
    return this.state !== "idle" || this.nextPresentation !== null;
  }

  get generation(): number | undefined {
    return this.activeGeneration < 0 ? undefined : this.activeGeneration;
  }

  get poseLeadSamples(): number {
    return this.currentPoseLeadSamples;
  }

  /** Exact authored lip closure at the audible, unshifted audio timestamp. */
  articulationClosureAt(mediaTimeSeconds: number): number {
    assertMediaTime(mediaTimeSeconds);
    const audiblePresentation = this.presentationForMediaTime(mediaTimeSeconds);
    if (audiblePresentation !== this) {
      return audiblePresentation.articulationClosureAt(mediaTimeSeconds);
    }
    const timeline = this.compactTimeline;
    if (
      this.state !== "active" ||
      timeline === null ||
      mediaTimeSeconds < this.anchorMediaTimeSeconds
    ) {
      return 0;
    }
    const absoluteSample = this.sampleTime(mediaTimeSeconds);
    if (absoluteSample < this.generationStartSample) return 0;
    let closure = 0;
    const track = timeline.articulationClosureTrack;
    if (track !== undefined) {
      const relativeSample = speechSampleTime(
        absoluteSample - this.generationStartSample,
      );
      closure = sampleQueensBilabialClosure(track, relativeSample);
    }
    const releaseStart = this.releaseStartSample;
    const neutralAt = this.neutralAtSample;
    if (
      releaseStart !== null &&
      neutralAt !== null &&
      absoluteSample > releaseStart &&
      absoluteSample < neutralAt
    ) {
      const position =
        (absoluteSample - releaseStart) / (neutralAt - releaseStart);
      const smoothClosure = position * position * (3 - 2 * position);
      closure = Math.max(closure, smoothClosure);
    }
    return closure;
  }

  /**
   * Retain one validated finite timeline. The caller transfers ownership of
   * the timeline buffers for the duration of the stage; no copy or per-frame
   * envelope is created here.
   */
  stageCompactTimeline(
    stageId: string,
    generation: number,
    timeline: FiniteLipTimeline,
  ): boolean {
    assertStageId(stageId);
    assertGeneration(generation);
    if (generation <= this.latestAcceptedGeneration) {
      return false;
    }
    assertFiniteLipTimeline(timeline);

    if (this.state !== "idle") {
      if (!this.canQueueSecondTimeline || this.nextPresentation !== null) {
        return false;
      }
      const next = new QueensLipPresentation(
        this.poseLeadOverrideSamples === null
          ? {}
          : {
              poseLeadMilliseconds:
                this.poseLeadOverrideSamples * 1_000 /
                QUEENS_SPEECH_SAMPLE_RATE_HZ,
            },
        false,
      );
      if (!next.stageCompactTimeline(stageId, generation, timeline)) {
        return false;
      }
      this.nextPresentation = next;
      this.latestAcceptedGeneration = generation;
      return true;
    }

    this.compactStageId = stageId;
    this.compactGeneration = generation;
    this.compactTimeline = timeline;
    this.currentPoseLeadSamples =
      this.poseLeadOverrideSamples ?? queensTimelinePoseLeadSamples(timeline);
    this.latestAcceptedGeneration = generation;
    this.state = "staged";
    return true;
  }

  /**
   * Anchor a staged finite timeline, or re-anchor that same active tuple.
   * Re-activation changes only the media-to-speech clock mapping. The grid
   * origin, hard boundaries and sidecars remain those validated on activation.
   */
  activateCompactTimeline(
    stageId: string,
    generation: number,
    anchor: CompactLipTimelineAnchor,
  ): CompactLipTimelineActivation | false {
    assertStageId(stageId);
    assertGeneration(generation);
    if (
      stageId !== this.compactStageId ||
      generation !== this.compactGeneration
    ) {
      return this.nextPresentation?.activateCompactTimeline(
        stageId,
        generation,
        anchor,
      ) ?? false;
    }
    const isStaged =
      this.state === "staged" &&
      stageId === this.compactStageId &&
      generation === this.compactGeneration;
    const isActive =
      this.state === "active" &&
      stageId === this.compactStageId &&
      generation === this.compactGeneration;
    if (!isStaged && !isActive) return false;

    const mediaTimeSeconds = anchor.mediaTimeSeconds;
    assertMediaTime(mediaTimeSeconds);
    const start = speechSampleTime(anchor.startSample);
    const offset = speechSampleTime(anchor.offsetSamples ?? 0);
    const anchorSample = speechSampleTime(start + offset);
    if (isActive) {
      this.anchorMediaTimeSeconds = mediaTimeSeconds;
      this.anchorStartSample = anchorSample;
      return "reanchored";
    }

    const neutral = anchor.neutralAtSample === undefined
      ? null
      : speechSampleTime(anchor.neutralAtSample);
    const releaseStart = anchor.releaseStartSample === undefined
      ? null
      : speechSampleTime(anchor.releaseStartSample);
    assertPresentationBoundaries(
      start,
      neutral,
      releaseStart,
      anchor.mouthGateTransitions,
      anchor.visemeCueTrack,
    );

    this.installPresentationAnchor(
      generation,
      mediaTimeSeconds,
      start,
      neutral,
      releaseStart,
      anchor.mouthGateTransitions,
      anchor.visemeCueTrack,
    );
    this.anchorStartSample = anchorSample;
    this.state = "active";
    return "activated";
  }

  /** Release exactly one compact stage. Active cancellation emits neutral. */
  cancelCompactTimeline(
    stageId: string,
    generation: number,
  ): CompactLipTimelineCancellation {
    assertStageId(stageId);
    assertGeneration(generation);
    if (
      stageId !== this.compactStageId ||
      generation !== this.compactGeneration
    ) {
      const next = this.nextPresentation;
      if (next === null) return "absent";
      const disposition = next.cancelCompactTimeline(stageId, generation);
      if (disposition !== "absent" && !next.isResident) {
        this.nextPresentation = null;
      }
      return disposition;
    }
    if (this.state === "staged") {
      this.releaseCompactTimeline();
      this.promoteNextPresentation();
      return "staged";
    }
    if (this.state === "active") {
      this.releaseSidecars();
      this.releaseCompactTimeline();
      this.promoteNextPresentation();
      return "active";
    }
    return "absent";
  }

  /** Return control to a non-timeline/manual lip source. */
  deactivate(): boolean {
    if (this.state === "idle" && this.nextPresentation === null) return false;
    this.nextPresentation?.deactivate();
    this.nextPresentation = null;
    this.releaseSidecars();
    this.releaseCompactTimeline();
    return true;
  }

  sampleInto<T extends QueensSpeechPose>(
    mediaTimeSeconds: number,
    output: T,
  ): T | undefined {
    assertQueensSpeechPose(output);
    const sampled = this.sampleMorphologyInto(mediaTimeSeconds, output);
    if (sampled === undefined) return undefined;
    finishQueensTimelinePose(output);
    output.closure = output.rest ? 0 : this.articulationClosureAt(mediaTimeSeconds);
    if (output.closure === 0) output.labialRounding = undefined;
    return output;
  }

  private sampleMorphologyInto<T extends QueensSpeechPose>(
    mediaTimeSeconds: number,
    output: T,
  ): T | undefined {
    assertMediaTime(mediaTimeSeconds);
    const audiblePresentation = this.presentationForMediaTime(
      mediaTimeSeconds,
    );
    if (audiblePresentation !== this) {
      return audiblePresentation.sampleMorphologyInto(
        mediaTimeSeconds,
        output,
      );
    }
    if (this.state !== "active") {
      if (this.nextPresentation?.isActive) {
        writeQueensRestSpeechPose(output);
        return output;
      }
      return undefined;
    }
    const elapsedMediaSeconds =
      mediaTimeSeconds - this.anchorMediaTimeSeconds;
    const poseMediaTimeSeconds =
      mediaTimeSeconds +
      this.currentPoseLeadSamples / QUEENS_SPEECH_SAMPLE_RATE_HZ;
    const posePresentation = this.presentationForPoseMediaTime(
      poseMediaTimeSeconds,
    );
    if (elapsedMediaSeconds < 0) {
      if (
        !posePresentation.hasPoseSampleAtMediaTime(poseMediaTimeSeconds)
      ) {
        writeQueensRestSpeechPose(output);
        return output;
      }
      const poseSample = posePresentation.sampleTime(
        poseMediaTimeSeconds,
      );
      if (
        !posePresentation.sampleCompactExpressionInto(
          poseSample,
          output,
        )
      ) {
        writeQueensRestSpeechPose(output);
        return output;
      }
      // Pose anticipation is allowed before the audio edge, but the discrete
      // idle/speaking selector and every audio-clock sidecar remain silent.
      output.activity = "idle";
      return output;
    }

    const currentSample = this.sampleTime(mediaTimeSeconds);
    // A owns the audible sidecars until B's exact audio anchor, but B may own
    // the pose during its explicit look-ahead. A's terminal neutral
    // must therefore not erase B's pre-roll pose.
    if (
      posePresentation === this &&
      this.neutralAtSample !== null &&
      currentSample >= this.neutralAtSample
    ) {
      writeQueensRestSpeechPose(output);
      this.finishOutputOwnership();
      return output;
    }
    const poseSample = posePresentation.sampleTime(
      poseMediaTimeSeconds,
    );
    if (
      !posePresentation.sampleCompactExpressionInto(
        poseSample,
        output,
      )
    ) {
      writeQueensRestSpeechPose(output);
      return output;
    }
    if (posePresentation === this) {
      const visemeCueTrack = this.visemeCueTrack;
      if (visemeCueTrack !== null) {
        applyQueensVisemeCorrectionInPlace(
          visemeCueTrack,
          currentSample,
          output,
          this.visemeSample,
        );
      }
      // Sidecars belong to the same audio/timeline owner. Applying A's release
      // or pause gate to B's look-ahead pose would erase B just before its
      // absolute audio edge.
      this.applyReleaseEnvelope(currentSample, output);
      this.applyInternalPauseGate(currentSample, output);
    }
    return output;
  }

  /**
   * Sample a pause-linked blink and its exact start on the absolute media clock.
   * The caller owns `output`; neither the audio nor render hot path allocates.
   */
  samplePauseBlinkInto<T extends MutableQueensPauseBlinkPresentationSample>(
    mediaTimeSeconds: number,
    output: T,
  ): T {
    assertMediaTime(mediaTimeSeconds);
    output.value = 0;
    output.startMediaTimeSeconds = null;
    const audiblePresentation = this.presentationForMediaTime(mediaTimeSeconds);
    if (audiblePresentation !== this) {
      return audiblePresentation.samplePauseBlinkInto(mediaTimeSeconds, output);
    }
    const transitions = this.mouthGateTransitions;
    const releaseStart = this.releaseStartSample;
    if (
      this.state !== "active" ||
      transitions === null ||
      transitions.length === 0 ||
      releaseStart === null ||
      mediaTimeSeconds < this.anchorMediaTimeSeconds
    ) {
      return output;
    }
    const atSample = this.sampleTime(mediaTimeSeconds);
    const source = sampleQueensPauseLinkedBlinkInto(
      transitions,
      atSample,
      releaseStart,
      this.pauseBlinkSourceSample,
    );
    output.value = source.value;
    if (source.startSample !== null) {
      output.startMediaTimeSeconds = this.anchorMediaTimeSeconds +
        (source.startSample - this.anchorStartSample) /
          QUEENS_SPEECH_SAMPLE_RATE_HZ;
    }
    return output;
  }

  /** Sample only the envelope for callers that do not arbitrate eye ownership. */
  pauseBlinkAt(mediaTimeSeconds: number): number {
    return this.samplePauseBlinkInto(
      mediaTimeSeconds,
      this.pauseBlinkValueSample,
    ).value;
  }

  diagnostics(): Readonly<{
    active: boolean;
    generation: number | null;
    state: QueensLipPresentationState;
    frameCount: number;
    neutralAtSample: number | null;
    releaseStartSample: number | null;
    mouthGatePauseCount: number;
    visemeCueCount: number;
    poseLeadSamples: number;
    residentTimelines: number;
    nextGeneration: number | null;
  }> {
    return {
      active: this.isActive,
      generation:
        this.activeGeneration < 0 ? null : this.activeGeneration,
      state: this.state,
      frameCount: this.compactTimeline?.frameCount ?? 0,
      neutralAtSample: this.neutralAtSample,
      releaseStartSample: this.releaseStartSample,
      mouthGatePauseCount:
        (this.mouthGateTransitions?.length ?? 0) /
        QUEENS_MOUTH_GATE_TRANSITION_STRIDE,
      visemeCueCount:
        (this.visemeCueTrack?.length ?? 0) / QUEENS_VISEME_CUE_STRIDE,
      poseLeadSamples: this.poseLeadSamples,
      residentTimelines:
        (this.state === "idle" ? 0 : 1) +
        (this.nextPresentation?.isResident ? 1 : 0),
      nextGeneration: this.nextPresentation?.generation ?? null,
    };
  }

  /** Direct uniform-grid lookup; no search, view or envelope is allocated. */
  private sampleCompactExpressionInto(
    atSample: SpeechSampleTime,
    output: QueensSpeechPose,
  ): boolean {
    const timeline = this.compactTimeline;
    if (timeline === null) return false;
    const relativeSample = atSample - this.generationStartSample;
    if (relativeSample < timeline.firstCenterSample) return false;

    const framePosition =
      (relativeSample - timeline.firstCenterSample) / timeline.sampleStep;
    const lastFrame = timeline.frameCount - 1;
    const lowerFrame = framePosition >= lastFrame
      ? lastFrame
      : Math.floor(framePosition);
    const upperFrame = lowerFrame >= lastFrame ? lastFrame : lowerFrame + 1;
    const fraction = upperFrame === lowerFrame
      ? 0
      : framePosition - lowerFrame;
    const lowerOffset = lowerFrame * timeline.channelCount;
    const upperOffset = upperFrame * timeline.channelCount;
    const values = timeline.values;

    for (let channel = 0; channel < QUEENS_SPEECH_MORPHOLOGY.length; channel += 1) {
      const lowerValue = values[lowerOffset + channel]!;
      output[QUEENS_SPEECH_MORPHOLOGY[channel]!] = Math.fround(lowerValue +
        (values[upperOffset + channel]! - lowerValue) * fraction);
    }
    const articulators = timeline.articulatorValues;
    for (let channel = 0; channel < QUEENS_SPEECH_ARTICULATORS.length; channel++) {
      const lowerValue = articulators?.[lowerFrame * 2 + channel] ?? 0;
      const upperValue = articulators?.[upperFrame * 2 + channel] ?? 0;
      output[QUEENS_SPEECH_ARTICULATORS[channel]!] = Math.fround(
        lowerValue + (upperValue - lowerValue) * fraction,
      );
    }
    const jaw = timeline.jawValues;
    output.jawOpening = jaw === undefined ? undefined : Math.fround(
      sampleJawInterval(jaw, lowerFrame, upperFrame, fraction),
    );
    output.labialRounding = timeline.preserveLabialRounding
      ? Math.max(0, Math.min(1, -output.width / .34)) : undefined;
    output.activity = timeline.activity[lowerFrame] === 1 ? "idle" : "speaking";
    return true;
  }

  private installPresentationAnchor(
    generation: number,
    mediaTimeSeconds: number,
    startSample: SpeechSampleTime,
    neutralAtSample: SpeechSampleTime | null,
    releaseStartSample: SpeechSampleTime | null,
    mouthGateTransitions: QueensMouthGateTransitions | undefined,
    visemeCueTrack: QueensVisemeCueTrack | undefined,
  ): void {
    this.activeGeneration = generation;
    this.anchorMediaTimeSeconds = mediaTimeSeconds;
    this.anchorStartSample = startSample;
    this.generationStartSample = startSample;
    this.neutralAtSample = neutralAtSample;
    this.releaseStartSample = releaseStartSample;
    this.mouthGateTransitions = mouthGateTransitions ?? null;
    this.visemeCueTrack = visemeCueTrack ?? null;
  }

  private finishOutputOwnership(): void {
    // With B resident, A must stay addressable until the runtime retires it
    // after B's anchor and the renderer's finite response tail.  Promoting B
    // here would hide its pre-anchor look-ahead behind its own start guard.
    if (this.nextPresentation !== null) return;
    this.releaseSidecars();
    this.releaseCompactTimeline();
  }

  private releaseCompactTimeline(): void {
    this.compactTimeline = null;
    this.compactStageId = null;
    this.compactGeneration = -1;
    this.activeGeneration = -1;
    this.state = "idle";
  }

  private presentationForMediaTime(
    mediaTimeSeconds: number,
  ): QueensLipPresentation {
    const next = this.nextPresentation;
    return next?.state === "active" &&
        mediaTimeSeconds >= next.anchorMediaTimeSeconds
      ? next
      : this;
  }

  /** Keep A until B owns an actual grid sample; never insert a neutral notch. */
  private presentationForPoseMediaTime(
    mediaTimeSeconds: number,
  ): QueensLipPresentation {
    const next = this.nextPresentation;
    const timeline = next?.compactTimeline;
    return next?.state === "active" &&
        timeline !== null &&
        timeline !== undefined &&
        mediaTimeSeconds >=
          next.anchorMediaTimeSeconds +
            timeline.firstCenterSample / QUEENS_SPEECH_SAMPLE_RATE_HZ
      ? next
      : this;
  }

  private hasPoseSampleAtMediaTime(mediaTimeSeconds: number): boolean {
    const timeline = this.compactTimeline;
    return this.state === "active" &&
      timeline !== null &&
      mediaTimeSeconds >=
        this.anchorMediaTimeSeconds +
          timeline.firstCenterSample / QUEENS_SPEECH_SAMPLE_RATE_HZ;
  }

  /** Recycle slot A by moving the already-activated B references into it. */
  private promoteNextPresentation(): void {
    const next = this.nextPresentation;
    if (next === null || !next.isResident) {
      this.nextPresentation = null;
      return;
    }
    this.currentPoseLeadSamples = next.currentPoseLeadSamples;
    this.activeGeneration = next.activeGeneration;
    this.anchorMediaTimeSeconds = next.anchorMediaTimeSeconds;
    this.anchorStartSample = next.anchorStartSample;
    this.generationStartSample = next.generationStartSample;
    this.neutralAtSample = next.neutralAtSample;
    this.releaseStartSample = next.releaseStartSample;
    this.mouthGateTransitions = next.mouthGateTransitions;
    this.visemeCueTrack = next.visemeCueTrack;
    this.compactStageId = next.compactStageId;
    this.compactGeneration = next.compactGeneration;
    this.compactTimeline = next.compactTimeline;
    this.state = next.state;
    this.nextPresentation = null;
  }

  /** Map one absolute media timestamp onto the exact 16 kHz speech clock. */
  private sampleTime(
    mediaTimeSeconds: number,
  ): SpeechSampleTime {
    const elapsedSamples = Math.round(
      (mediaTimeSeconds - this.anchorMediaTimeSeconds) *
        QUEENS_SPEECH_SAMPLE_RATE_HZ,
    );
    if (!Number.isSafeInteger(elapsedSamples)) {
      throw new RangeError("media time exceeds the exact speech-clock range");
    }
    return speechSampleTime(this.anchorStartSample + elapsedSamples);
  }

  /** Damp morphology while keeping speech activity discrete. */
  private applyReleaseEnvelope(
    atSample: SpeechSampleTime,
    output: QueensSpeechPose,
  ): void {
    const releaseStart = this.releaseStartSample;
    const neutralAt = this.neutralAtSample;
    if (
      releaseStart === null ||
      neutralAt === null ||
      atSample <= releaseStart ||
      atSample >= neutralAt
    ) {
      return;
    }
    const duration = neutralAt - releaseStart;
    if (duration <= 0) return;
    const position = (atSample - releaseStart) / duration;
    const positionSquared = position * position;
    const smoothstep = positionSquared * (3 - 2 * position);
    blendQueensMouthTowardNeutral(output, 1 - smoothstep);
  }

  /** Apply the audio-clock gate without changing speech activity. */
  private applyInternalPauseGate(
    atSample: SpeechSampleTime,
    output: QueensSpeechPose,
  ): void {
    const transitions = this.mouthGateTransitions;
    if (transitions === null || transitions.length === 0) return;
    const gain = queensMouthGateGainAt(transitions, atSample);
    if (gain >= 1) return;
    blendQueensMouthTowardNeutral(output, gain);
  }

  private releaseSidecars(): void {
    this.mouthGateTransitions = null;
    this.visemeCueTrack = null;
    this.visemeSample.classId = 0;
    this.visemeSample.envelope = 0;
    this.visemeSample.strength = 0;
    this.visemeSample.confidence = 0;
  }
}

function assertStageId(stageId: string): void {
  if (typeof stageId !== "string" || stageId.length === 0) {
    throw new TypeError("compact lip stage id must be a non-empty string");
  }
}

function assertPresentationBoundaries(
  start: SpeechSampleTime,
  neutral: SpeechSampleTime | null,
  releaseStart: SpeechSampleTime | null,
  mouthGateTransitions: QueensMouthGateTransitions | undefined,
  visemeCueTrack: QueensVisemeCueTrack | undefined,
): void {
  if (neutral !== null && neutral < start) {
    throw new RangeError("lip neutral boundary cannot precede its start");
  }
  if (
    releaseStart !== null &&
    (neutral === null || releaseStart < start || releaseStart > neutral)
  ) {
    throw new RangeError(
      "lip release must stay between its start and neutral boundary",
    );
  }
  if (mouthGateTransitions !== undefined) {
    assertQueensMouthGateTransitions(
      mouthGateTransitions,
      start,
      neutral ?? undefined,
    );
  }
  if (visemeCueTrack !== undefined) {
    if (releaseStart === null) {
      throw new RangeError(
        "viseme cue track requires an audible release boundary",
      );
    }
    assertQueensVisemeCueTrack(visemeCueTrack, start, releaseStart);
  }
}

function assertGeneration(generation: number): void {
  if (!Number.isSafeInteger(generation) || generation < 0) {
    throw new RangeError("generation must be a non-negative safe integer");
  }
}

function assertMediaTime(mediaTimeSeconds: number): void {
  if (!Number.isFinite(mediaTimeSeconds) || mediaTimeSeconds < 0) {
    throw new RangeError("media time must be a finite non-negative number");
  }
}
