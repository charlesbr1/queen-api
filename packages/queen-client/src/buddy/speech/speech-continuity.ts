const CLOCK_GRACE_MS = 92;
const RELEASE_MS = 160;
const RESUME_MS = 82;

function ease(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

/** Follow the hardware playback cursor, with a short wall-clock release when it stops. */
export class QueensSpeechContinuity {
  private session: object | null | undefined;
  private started = false;
  private seconds = 0;
  private releaseAt = -Infinity;
  private resumeAt = -Infinity;
  private resumeFrom = 1;

  /** Sample with wall-clock milliseconds and media-clock seconds for a single source. */
  sample(session: object | null | undefined, now: number, seconds: number, playing: boolean): number {
    if (session !== this.session || (playing && seconds < this.seconds)) {
      this.session = session;
      this.started = false;
    }
    if (!this.started) {
      if (!playing) return 0;
      this.started = true;
      this.seconds = seconds;
      this.releaseAt = now + CLOCK_GRACE_MS;
      this.resumeAt = -Infinity;
      this.resumeFrom = 1;
    } else if (playing && seconds > this.seconds) {
      // A slow render can arrive late while the audio has advanced normally.
      if (now - (seconds - this.seconds) * 1000 > this.releaseAt) {
        this.resumeFrom = this.gainAt(now);
        this.resumeAt = now;
      }
      this.seconds = seconds;
      this.releaseAt = now + CLOCK_GRACE_MS;
    } else if (!playing) {
      this.releaseAt = Math.min(this.releaseAt, now);
    }
    return this.gainAt(now);
  }

  isReleased(now: number): boolean {
    return this.started && now - this.releaseAt >= RELEASE_MS;
  }

  private gainAt(now: number): number {
    const restored = ease((Math.min(now, this.releaseAt) - this.resumeAt) / RESUME_MS);
    return (this.resumeFrom + (1 - this.resumeFrom) * restored)
      * (1 - ease((now - this.releaseAt) / RELEASE_MS));
  }
}
