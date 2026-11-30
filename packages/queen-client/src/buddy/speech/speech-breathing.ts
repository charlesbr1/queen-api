/** Seconds on the delivered audio clock. Estimated sentence bounds may occupy
 * time, but cannot establish a safe place to inhale. */
export interface QueenBreathWord { readonly start: number; readonly end: number; readonly measured: boolean; }
export interface QueenBreathSample { readonly amount: number; readonly phase: "inhale" | "exhale"; }
interface BreathSpan { readonly start: number; readonly end: number; readonly from: number; readonly to: number; readonly phase: QueenBreathSample["phase"]; }
const ease = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * t * (t * (t * 6 - 15) + 10); };
const reserve = (peak: number, seconds: number): number => .1 + (peak - .1) * Math.exp(-seconds / 3.4);
/** A confirmed quiet interval on the delivered audio clock, in seconds. */
export interface QueenBreathGap { readonly start: number; readonly end: number; }
function inhale(gap: QueenBreathGap, at: number, peak: number): BreathSpan {
  const duration = gap.end - gap.start;
  // Finish before the next word, including the small tissue/shoulder delay.
  const end = gap.end - .09, start = Math.max(gap.start + .035, end - .82);
  const low = peak <= .1 ? peak : reserve(peak, start - at);
  const intake = .4 + .27 * ease((duration - .3) / .55) + .03 * Math.min(1, (gap.start - at) / 7);
  return { start, end, from: low, to: Math.min(.98, low + intake), phase: "inhale" };
}

/** Integrate a smooth flow ramp, then maintain flow through the phrase. Easing
 * the entire expiration made the first/last second appear completely frozen. */
function expiration(elapsed: number, duration: number): number {
  const t = Math.max(0, Math.min(duration, elapsed)), ramp = Math.min(.22, duration * .12);
  const integral = (x: number): number => x ** 4 * (x * x - 3 * x + 2.5);
  if (t < ramp) return ramp * integral(t / ramp) / (duration - ramp);
  if (t > duration - ramp) return 1 - ramp * integral((duration - t) / ramp) / (duration - ramp);
  return (t - ramp / 2) / (duration - ramp);
}

function occupiedWords(words: readonly QueenBreathWord[]): QueenBreathWord[] {
  const occupied: QueenBreathWord[] = [];
  const sorted = words.filter(word => Number.isFinite(word.start) && Number.isFinite(word.end) && word.start >= 0 && word.end > word.start)
    .sort((a, b) => a.start - b.start);
  for (const word of sorted) {
    const previous = occupied.at(-1);
    if (previous !== undefined && word.start <= previous.end) {
      occupied[occupied.length - 1] = { start: previous.start, end: Math.max(previous.end, word.end), measured: previous.measured && word.measured };
    } else occupied.push(word);
  }
  return occupied;
}
function gapsBetween(occupied: readonly QueenBreathWord[]): QueenBreathGap[] {
  const gaps: QueenBreathGap[] = [];
  let left: QueenBreathWord | undefined;
  for (const right of occupied) {
    if (left?.measured === true && right.measured && right.start - left.end >= .3) gaps.push({ start: left.end, end: right.start });
    left = right;
  }
  return gaps;
}
function skipGap(gap: QueenBreathGap, next: QueenBreathGap | undefined, phrase: number): boolean {
  const duration = gap.end - gap.start;
  if (phrase < 2.4 || phrase < 3.8 && duration < .52) return true;
  return phrase < 6 && duration < .5 && next !== undefined && next.start - gap.end < 1.2 && next.end - next.start > duration + .12;
}

/** A seekable breath score, not a wall-clock oscillator. Only measured inter-word
 * gaps can refill the chest. Small gaps are skipped; a longer nearby pause wins.
 * Smooth flow ramps keep velocity and acceleration continuous at phrase edges. */
export class QueenSpeechBreathing {
  private readonly spans: readonly BreathSpan[];
  constructor(words: readonly QueenBreathWord[]) {
    const occupied = occupiedWords(words), gaps = gapsBetween(occupied);
    const spans: BreathSpan[] = [];
    let at = 0, peak = .88;
    for (const [i, gap] of gaps.entries()) {
      const phrase = gap.start - at;
      if (skipGap(gap, gaps[i + 1], phrase)) continue;
      const intake = inhale(gap, at, peak);
      spans.push({ start: at, end: intake.start, from: peak, to: intake.from, phase: "exhale" }, intake);
      peak = intake.to;
      at = intake.end;
    }
    spans.push({ start: at, end: Math.max(at + 8, occupied.at(-1)?.end ?? 0), from: peak, to: .1, phase: "exhale" });
    this.spans = spans;
  }
  sample(seconds: number): QueenBreathSample {
    const time = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    let low = 0, high = this.spans.length - 1;
    while (low < high) {
      const middle = (low + high) >>> 1, candidate = this.spans[middle];
      if (candidate !== undefined && candidate.end <= time) low = middle + 1; else high = middle;
    }
    const span = this.spans[low];
    if (span === undefined) return { amount: .1, phase: "exhale" };
    const elapsed = time - span.start, duration = span.end - span.start;
    const progress = span.phase === "inhale" ? ease(elapsed / duration) : expiration(elapsed, duration);
    return { amount: span.from + (span.to - span.from) * progress, phase: span.phase };
  }
}

/** Extend a forward-only stream without re-planning any already visible breath. */
export class QueenLiveSpeechBreathing {
  private at: number;
  private peak: number;
  private intake: BreathSpan | undefined;

  constructor(seconds: number, amount: number) {
    this.at = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    this.peak = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : .1;
  }

  sample(seconds: number, gap?: QueenBreathGap): QueenBreathSample {
    seconds = Number.isFinite(seconds) ? Math.max(this.at, seconds) : this.at;
    if (this.intake !== undefined && seconds >= this.intake.end) {
      this.at = this.intake.end;
      this.peak = this.intake.to;
      this.intake = undefined;
    }
    if (this.intake === undefined && gap !== undefined && Number.isFinite(gap.start) &&
      Number.isFinite(gap.end) && gap.end - gap.start >= .3 && !skipGap(gap, undefined, gap.start - this.at)) {
      const planned = inhale(gap, this.at, this.peak);
      if (seconds <= planned.start) this.intake = planned;
    }
    const span = this.intake;
    if (span !== undefined && seconds >= span.start) {
      return { amount: span.from + (span.to - span.from) * ease((seconds - span.start) / (span.end - span.start)), phase: "inhale" };
    }
    const amount = this.peak <= .1 ? this.peak : reserve(this.peak, Math.max(0, seconds - this.at));
    return { amount, phase: "exhale" };
  }
}
