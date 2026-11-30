import {
  QUEENS_SPEECH_SAMPLE_RATE_HZ,
  speechSampleTime,
  type SpeechSampleTime,
} from "./speech-sample-time.js";

export interface QueensAlignedWord {
  readonly text: string;
  readonly startSample: SpeechSampleTime;
  readonly endSample: SpeechSampleTime;
  readonly confidence?: number;
  /** Ordered IPA phones supplied by the speech service for this word. */
  readonly phonemes?: readonly string[];
  /** Acoustically measured IPA emissions on the same 16 kHz clock. */
  readonly phones?: readonly QueensAlignedPhone[];
}

export type QueensWordAlignment = readonly QueensAlignedWord[];

export interface QueensAlignedPhone {
  readonly symbol: string;
  readonly startSample: SpeechSampleTime;
  readonly endSample: SpeechSampleTime;
  readonly confidence?: number;
}

export function assertQueensWordAlignment(
  value: unknown,
  maximumSample: SpeechSampleTime,
): asserts value is QueensWordAlignment {
  speechSampleTime(maximumSample);
  if (!Array.isArray(value)) {
    throw new TypeError("word alignment must be an array");
  }
  let previousEnd = 0;
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index] as Partial<QueensAlignedWord> | null;
    if (
      item === null ||
      typeof item !== "object" ||
      typeof item.text !== "string" ||
      item.text.trim().length === 0
    ) {
      throw new TypeError(`word alignment item ${index} has invalid text`);
    }
    const start = speechSampleTime(Number(item.startSample));
    const end = speechSampleTime(Number(item.endSample));
    if (start < previousEnd || start >= end || end > maximumSample) {
      throw new RangeError(
        `word alignment item ${index} must be ordered and bounded by the audio`,
      );
    }
    if (
      item.confidence !== undefined &&
      (!Number.isFinite(item.confidence) ||
        item.confidence < 0 ||
        item.confidence > 1)
    ) {
      throw new RangeError(
        `word alignment item ${index} confidence must be within [0, 1]`,
      );
    }
    if (item.phonemes !== undefined) {
      assertWordPhonemes(item.phonemes, index);
    }
    if (item.phones !== undefined) {
      assertAlignedPhones(item.phones, index, start, end);
    }
    previousEnd = end;
  }
}

export interface QueensAlignedWordSeconds {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly confidence?: number;
  readonly phonemes?: readonly string[];
  readonly phones?: readonly QueensAlignedPhoneSeconds[];
}

export interface QueensAlignedPhoneSeconds {
  readonly symbol: string;
  readonly start: number;
  readonly end: number;
  readonly confidence?: number;
}

/** Convert one server response to the exact 16 kHz protocol clock. */
export function queensWordAlignmentFromSeconds(
  value: readonly QueensAlignedWordSeconds[],
  maximumSample: SpeechSampleTime,
): QueensWordAlignment {
  if (!Array.isArray(value)) {
    throw new TypeError("word alignment seconds must be an array");
  }
  const result = new Array<QueensAlignedWord>(value.length);
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    if (
      item === undefined ||
      typeof item.text !== "string" ||
      !Number.isFinite(item.start) ||
      !Number.isFinite(item.end)
    ) {
      throw new TypeError(`word alignment item ${index} is malformed`);
    }
    result[index] = Object.freeze({
      text: item.text,
      startSample: speechSampleTime(Math.max(
        0,
        Math.round(item.start * QUEENS_SPEECH_SAMPLE_RATE_HZ),
      )),
      endSample: speechSampleTime(Math.min(
        maximumSample,
        Math.round(item.end * QUEENS_SPEECH_SAMPLE_RATE_HZ),
      )),
      ...(item.confidence === undefined
        ? {}
        : { confidence: item.confidence }),
      ...(item.phonemes === undefined
        ? {}
        : { phonemes: Object.freeze([...item.phonemes]) }),
      ...(item.phones === undefined
        ? {}
        : {
            phones: Object.freeze(item.phones.map(
              (phone: QueensAlignedPhoneSeconds) => Object.freeze({
              symbol: phone.symbol,
              startSample: secondsToBoundedSample(phone.start, maximumSample),
              endSample: secondsToBoundedSample(phone.end, maximumSample),
              ...(phone.confidence === undefined
                ? {}
                : { confidence: phone.confidence }),
              }),
            )),
          }),
    });
  }
  assertQueensWordAlignment(result, maximumSample);
  return Object.freeze(result);
}

function secondsToBoundedSample(
  seconds: number,
  maximumSample: SpeechSampleTime,
): SpeechSampleTime {
  if (!Number.isFinite(seconds)) {
    throw new TypeError("aligned phone time must be finite");
  }
  return speechSampleTime(Math.min(
    maximumSample,
    Math.max(0, Math.round(seconds * QUEENS_SPEECH_SAMPLE_RATE_HZ)),
  ));
}

function assertWordPhonemes(
  value: unknown,
  wordIndex: number,
): asserts value is readonly string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(
      `word alignment item ${wordIndex} phonemes must be a non-empty array`,
    );
  }
  for (let index = 0; index < value.length; index += 1) {
    const phoneme = value[index];
    if (
      typeof phoneme !== "string" ||
      phoneme.length === 0 ||
      phoneme.length > 12 ||
      /\s/u.test(phoneme)
    ) {
      throw new TypeError(
        `word alignment item ${wordIndex} phoneme ${index} is invalid`,
      );
    }
  }
}

function assertAlignedPhones(
  value: unknown,
  wordIndex: number,
  wordStart: SpeechSampleTime,
  wordEnd: SpeechSampleTime,
): asserts value is readonly QueensAlignedPhone[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(
      `word alignment item ${wordIndex} phones must be a non-empty array`,
    );
  }
  let previousEnd = wordStart;
  for (let index = 0; index < value.length; index += 1) {
    const phone = value[index] as Partial<QueensAlignedPhone> | null;
    if (phone === null || typeof phone !== "object") {
      throw new TypeError(
        `word alignment item ${wordIndex} phone ${index} is malformed`,
      );
    }
    assertPhoneSymbol(phone.symbol, wordIndex, index);
    const start = speechSampleTime(Number(phone.startSample));
    const end = speechSampleTime(Number(phone.endSample));
    if (
      start < previousEnd ||
      start < wordStart ||
      start >= end ||
      end > wordEnd
    ) {
      throw new RangeError(
        `word alignment item ${wordIndex} phone ${index} must be ordered inside its word`,
      );
    }
    if (
      phone.confidence !== undefined &&
      (!Number.isFinite(phone.confidence) ||
        phone.confidence < 0 ||
        phone.confidence > 1)
    ) {
      throw new RangeError(
        `word alignment item ${wordIndex} phone ${index} confidence must be within [0, 1]`,
      );
    }
    previousEnd = end;
  }
}

function assertPhoneSymbol(
  value: unknown,
  wordIndex: number,
  phoneIndex: number,
): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 12 ||
    /\s/u.test(value)
  ) {
    throw new TypeError(
      `word alignment item ${wordIndex} phone ${phoneIndex} symbol is invalid`,
    );
  }
}
