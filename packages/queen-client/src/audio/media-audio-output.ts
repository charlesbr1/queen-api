import { assertQueensAudioPan, QueensAudioOutput } from './audio-pan.js';

export interface QueensMediaAudioOutputOptions {
  /** An interrupted captured context pauses the media first. Observer errors are isolated. */
  readonly onFault?: (error: Error) => void;
}

interface MediaGraph {
  readonly context: AudioContext;
  readonly source: MediaElementAudioSourceNode;
  readonly gain: GainNode;
  readonly output: QueensAudioOutput;
  owner: QueensMediaAudioOutput | undefined;
  routingError: Error | undefined;
}

const graphs = new WeakMap<HTMLMediaElement, Promise<MediaGraph | undefined>>();
const owners = new Set<QueensMediaAudioOutput>();
let sharedContext: Promise<AudioContext | undefined> | undefined;
let suspension: Promise<void> | undefined;

function running(context: AudioContext): boolean { return context.state === 'running'; }

async function createContext(): Promise<AudioContext | undefined> {
  const browser = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Constructor = browser.AudioContext ?? browser.webkitAudioContext;
  if (Constructor === undefined) return undefined;
  let context: AudioContext | undefined;
  try {
    context = new Constructor({ latencyHint: 'interactive' });
    await context.resume();
    if (!running(context)) throw new Error('Queen media audio context unavailable');
    return context;
  } catch {
    if (context !== undefined) await context.close().catch(() => undefined);
    // No media was captured: native playback remains usable.
    return undefined;
  }
}

function routeSource(graph: MediaGraph): void {
  try {
    graph.source.connect(graph.gain); graph.output.connect(graph.gain); graph.routingError = undefined;
  } catch (cause) {
    graph.routingError = new Error('Queen media audio output could not connect; playback is unavailable', { cause });
  }
}

async function createGraph(media: HTMLMediaElement): Promise<MediaGraph | undefined> {
  sharedContext ??= createContext();
  const context = await sharedContext;
  if (context === undefined) return undefined;
  await suspension;
  let graph: MediaGraph | undefined;
  try {
    if (!running(context)) await context.resume();
    if (!running(context)) throw new Error('Queen media audio context unavailable');
    const output = new QueensAudioOutput(context);
    const gain = context.createGain();
    const source = context.createMediaElementSource(media);
    graph = { context, source, gain, output, owner: undefined, routingError: undefined };
    routeSource(graph);
    return graph;
  } catch (cause) {
    // Retain an already captured element in the map: it cannot be recaptured
    // or made native by closing its context. Fail visibly on resume instead.
    if (graph !== undefined) {
      graph.routingError = new Error('Queen media audio output is unavailable', { cause }); return graph;
    }
    if (typeof cause === 'object' && cause !== null && 'name' in cause && cause.name === 'InvalidStateError') {
      // A source owned by another graph cannot be recaptured or restored to
      // native output. Expose this ownership error instead of promising sound.
      throw new Error('Queen media element is already captured by an external audio graph; use its existing output controller', { cause });
    }
    return undefined;
  }
}

function graphFor(media: HTMLMediaElement): Promise<MediaGraph | undefined> {
  let pending = graphs.get(media);
  if (pending === undefined) { pending = createGraph(media); graphs.set(media, pending); }
  return pending;
}

async function resumeGraph(graph: MediaGraph): Promise<void> {
  await suspension;
  try {
    if (!running(graph.context)) await graph.context.resume();
    if (!running(graph.context)) throw new Error('Audio context did not resume');
    if (graph.routingError !== undefined) routeSource(graph);
    if (graph.routingError !== undefined) throw graph.routingError;
  } catch (cause) {
    throw new Error('Queen media audio output could not resume; request another user play gesture', { cause });
  }
}

async function suspendUnused(graph: MediaGraph, media: HTMLMediaElement): Promise<void> {
  if (owners.size !== 0 || !media.paused || !running(graph.context)) return;
  suspension = graph.context.suspend().catch(() => undefined);
  await suspension;
}

/**
 * Optional balance for an existing media element; no player or media clock is
 * created. resume() must be requested from the user's playback gesture. It
 * never calls play(), changes volume/mute/currentTime, or loads a media URL.
 * Pause the element before awaiting dispose(). The one captured source can
 * then be reused by a fresh output wrapper without allocating a second source.
 */
export class QueensMediaAudioOutput {
  private readonly media: HTMLMediaElement;
  private readonly onFault: ((error: Error) => void) | undefined;
  private graph: MediaGraph | undefined;
  private pan = 0;
  private gainDb = 0;
  private disposed = false;
  private disposal: Promise<void> | undefined;
  private readonly stateChanged = (): void => {
    const graph = this.graph;
    if (graph?.owner !== this || running(graph.context) || this.media.paused) return;
    this.media.pause();
    const error = new Error(`Queen media audio context entered the ${graph.context.state} state`);
    try {
      if (this.onFault !== undefined) this.onFault(error);
      else this.media.dispatchEvent(new Event('error'));
    } catch { /* A host observer cannot prevent audio interruption cleanup. */ }
  };

  constructor(media: HTMLMediaElement, options: QueensMediaAudioOutputOptions = {}) {
    if (!media || typeof media.addEventListener !== 'function' || typeof media.pause !== 'function') throw new TypeError('Queen media output requires a media element');
    if (!options || typeof options !== 'object' || Object.keys(options).some(key => key !== 'onFault')) throw new TypeError('Unsupported Queen media output option');
    if (options.onFault !== undefined && typeof options.onFault !== 'function') throw new TypeError('Queen media onFault must be a function');
    this.media = media; this.onFault = options.onFault;
  }

  get audioPan(): number { return this.pan; }

  /** Borrow the resumed media clock/output for independent sound tracks.
   * The host owns its auxiliary nodes only: never close or suspend this context,
   * reconnect the captured voice, or send ambience through the voice panner. */
  get auxiliaryAudioGraph(): Readonly<{ context: AudioContext; destination: AudioNode }> | undefined {
    const graph = this.graph;
    return !this.disposed && graph?.owner === this
      ? { context: graph.context, destination: graph.context.destination } : undefined;
  }

  setAudioPan(pan: number): void {
    this.alive(); assertQueensAudioPan(pan); this.pan = pan;
    if (this.graph?.owner === this) this.graph.output.setAudioPan(pan);
  }

  /** Optional static headroom for a layered soundtrack. Attenuation only;
   * default unity, no compression, media volume or PCM/clock mutation. */
  setAudioGainDb(gainDb: number): void {
    this.alive();
    if (!Number.isFinite(gainDb) || gainDb < -12 || gainDb > 0) throw new RangeError('Queen media gain must be between -12 and 0 dB');
    this.gainDb = gainDb;
    if (this.graph?.owner === this) this.graph.gain.gain.setTargetAtTime(10 ** (gainDb / 20), this.graph.context.currentTime, .015);
  }

  async resume(): Promise<void> {
    this.alive();
    const graph = await graphFor(this.media);
    if (graph === undefined) return;
    await resumeGraph(graph);
    if (this.isDisposed()) { if (graph.owner === undefined) await suspendUnused(graph, this.media); return; }
    if (graph.owner !== undefined) { graph.owner.detach(); owners.delete(graph.owner); }
    graph.owner = this; this.graph = graph; owners.add(this);
    graph.context.addEventListener('statechange', this.stateChanged);
    graph.output.setAudioPan(this.pan);
    graph.gain.gain.value = 10 ** (this.gainDb / 20);
  }

  private isDisposed(): boolean { return this.disposed; }

  private alive(): void {
    if (this.disposed) throw new DOMException('Queen media audio output disposed', 'AbortError');
  }

  private detach(): void { this.graph?.context.removeEventListener('statechange', this.stateChanged); }

  dispose(): Promise<void> {
    if (this.disposal !== undefined) return this.disposal;
    this.disposed = true; this.detach();
    const graph = this.graph; this.graph = undefined;
    this.disposal = (async () => {
      if (graph?.owner !== this) return;
      graph.owner = undefined; owners.delete(this); graph.output.setAudioPan(0);
      graph.gain.gain.value = 1;
      await suspendUnused(graph, this.media);
    })();
    return this.disposal;
  }
}
