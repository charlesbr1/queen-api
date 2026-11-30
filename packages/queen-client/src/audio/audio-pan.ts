/** Output-only balance. PCM, transcript clocks and prepared lip timelines stay unchanged. */
export const QUEENS_AUDIO_PAN_RAMP_SECONDS = .15 as const;

export function assertQueensAudioPan(pan: number): void {
  if (typeof pan !== 'number' || !Number.isFinite(pan) || pan < -1 || pan > 1) {
    throw new RangeError('Queen audio pan must be finite and between -1 and 1');
  }
}

interface BalanceGraph {
  readonly input: GainNode;
  readonly splitter: ChannelSplitterNode;
  readonly left: GainNode;
  readonly right: GainNode;
  readonly merger: ChannelMergerNode;
}

function disconnect(node: AudioNode, destination?: AudioNode): void {
  try {
    if (destination === undefined) node.disconnect();
    else node.disconnect(destination);
  } catch { /* A failed or already disposed connection can be absent. */ }
}

function ramp(parameter: AudioParam, value: number, now: number): void {
  if (typeof parameter.cancelAndHoldAtTime === 'function') parameter.cancelAndHoldAtTime(now);
  else { parameter.cancelScheduledValues(now); parameter.setValueAtTime(parameter.value, now); }
  parameter.linearRampToValueAtTime(value, now + QUEENS_AUDIO_PAN_RAMP_SECONDS);
}

/**
 * One output route on an existing context. Until a non-zero pan is requested,
 * sources retain the direct connection, channels and gain.
 * The balanced graph duplicates mono as the destination already did, then
 * attenuates only the opposite channel. Unity at centre; no gain above one.
 * This avoids an equal-power panner's -3 dB centre and a compensator's clipping.
 */
export class QueensAudioOutput {
  private readonly context: AudioContext;
  private readonly sources = new Set<AudioNode>();
  private graph: BalanceGraph | undefined;
  private pan = 0;
  private appliedPan: number | undefined;
  private unavailable = false;
  private disposed = false;

  constructor(context: AudioContext) { this.context = context; }

  get audioPan(): number { return this.pan; }

  setAudioPan(pan: number): void {
    this.alive(); assertQueensAudioPan(pan); this.pan = pan;
    if (this.sources.size === 0) return;
    if (this.graph === undefined && pan !== 0) this.createGraph();
    this.applyPan();
  }

  private applyPan(): void {
    const graph = this.graph;
    if (graph === undefined || this.appliedPan === this.pan) return;
    try {
      ramp(graph.left.gain, this.pan > 0 ? 1 - this.pan : 1, this.context.currentTime);
      ramp(graph.right.gain, this.pan < 0 ? 1 + this.pan : 1, this.context.currentTime);
      this.appliedPan = this.pan;
    } catch { this.directOutput(); }
  }

  connect(source: AudioNode): () => void {
    this.alive();
    if (this.sources.has(source)) throw new Error('Queen audio source is already connected');
    if (this.graph === undefined && this.pan !== 0) this.createGraph();
    try { source.connect(this.input()); }
    catch {
      this.directOutput(); source.connect(this.context.destination);
    }
    this.sources.add(source); this.applyPan();
    let connected = true;
    return () => {
      if (!connected) return;
      connected = false; this.sources.delete(source); disconnect(source, this.input());
    };
  }

  private input(): AudioNode { return this.graph?.input ?? this.context.destination; }

  private createGraph(): void {
    if (this.unavailable || this.graph !== undefined) return;
    const nodes: AudioNode[] = [];
    try {
      const input = this.context.createGain(); nodes.push(input);
      const splitter = this.context.createChannelSplitter(2); nodes.push(splitter);
      const left = this.context.createGain(); nodes.push(left);
      const right = this.context.createGain(); nodes.push(right);
      const merger = this.context.createChannelMerger(2); nodes.push(merger);
      input.channelCount = 2; input.channelCountMode = 'explicit'; input.channelInterpretation = 'speakers';
      left.channelCount = 1; left.channelCountMode = 'explicit';
      right.channelCount = 1; right.channelCountMode = 'explicit';
      input.connect(splitter); splitter.connect(left, 0); splitter.connect(right, 1);
      left.connect(merger, 0, 0); right.connect(merger, 0, 1); merger.connect(this.context.destination);
      this.graph = { input, splitter, left, right, merger };
      for (const source of this.sources) {
        disconnect(source, this.context.destination); source.connect(input);
      }
    } catch {
      if (this.graph !== undefined) this.directOutput();
      else { nodes.forEach(node => { disconnect(node); }); this.unavailable = true; }
    }
  }

  private directOutput(): void {
    const graph = this.graph;
    this.unavailable = true;
    if (graph === undefined) return;
    for (const source of this.sources) {
      disconnect(source, graph.input); source.connect(this.context.destination);
    }
    this.graph = undefined; this.appliedPan = undefined;
    [graph.input, graph.splitter, graph.left, graph.right, graph.merger].forEach(node => { disconnect(node); });
  }

  private alive(): void {
    if (this.disposed) throw new DOMException('Queen audio output disposed', 'AbortError');
  }

  dispose(): void {
    if (this.disposed) return;
    for (const source of this.sources) disconnect(source, this.input());
    this.sources.clear();
    const graph = this.graph; this.graph = undefined;
    if (graph !== undefined) [graph.input, graph.splitter, graph.left, graph.right, graph.merger].forEach(node => { disconnect(node); });
    this.disposed = true;
  }
}
