import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

const SOURCE_AUDIO_FILE = "source.wav";
const DELIVERY_AUDIO_FILE = "audio.webm";
const ALIGNMENT_FILE = "alignment.json";
const ENCODER_TERMINATION_GRACE_MILLISECONDS = 500;
const ENCODER_KILL_GRACE_MILLISECONDS = 500;

export const TTS_DELIVERY_CONTENT_TYPE = "audio/webm; codecs=opus";

const WEBM_OPUS_ARGUMENTS = Object.freeze([
  "-hide_banner",
  "-loglevel",
  "error",
  "-nostdin",
  "-map_metadata",
  "-1",
  "-vn",
  "-ac",
  "1",
  "-c:a",
  "libopus",
  "-b:a",
  "48k",
  "-vbr",
  "on",
  "-application",
  "audio",
  "-frame_duration",
  "20",
  "-packet_loss",
  "0",
  "-fec",
  "0",
  "-f",
  "webm",
]);

function encoderHasExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForEncoderExit(child, timeoutMilliseconds) {
  if (encoderHasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    let timeout;
    const finish = (exited) => {
      clearTimeout(timeout);
      child.removeListener("exit", onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    timeout = setTimeout(() => finish(false), timeoutMilliseconds);
    timeout.unref?.();
    child.once("exit", onExit);
  });
}

async function terminateEncoderChild(
  child,
  terminationGraceMilliseconds,
  killGraceMilliseconds,
) {
  if (encoderHasExited(child)) return;
  try {
    child.kill("SIGTERM");
  } catch {}
  if (await waitForEncoderExit(child, terminationGraceMilliseconds)) return;
  if (!encoderHasExited(child)) {
    try {
      child.kill("SIGKILL");
    } catch {}
  }
  await waitForEncoderExit(child, killGraceMilliseconds);
}

function spawnWebmOpusEncoder(sourceAudioPath, deliveryAudioPath) {
  return spawn(
    "ffmpeg",
    [
      ...WEBM_OPUS_ARGUMENTS.slice(0, 4),
      "-i",
      sourceAudioPath,
      ...WEBM_OPUS_ARGUMENTS.slice(4),
      deliveryAudioPath,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
}

export function ttsSegmentEntryPaths(entryPath) {
  return Object.freeze({
    entryPath,
    sourceAudioPath: path.join(entryPath, SOURCE_AUDIO_FILE),
    audioPath: path.join(entryPath, DELIVERY_AUDIO_FILE),
    alignmentPath: path.join(entryPath, ALIGNMENT_FILE),
  });
}

/**
 * Encode the browser delivery copy while preserving the padded PCM WAV as the
 * authoritative source for forced alignment. Opus' encoder delay is carried by
 * the WebM track metadata, so standards-compliant decoders expose the same
 * presentation start and duration as the source timeline.
 */
export async function encodeTtsWebmOpus(
  sourceAudioPath,
  deliveryAudioPath,
  signal,
  {
    spawnEncoder = spawnWebmOpusEncoder,
    terminationGraceMilliseconds = ENCODER_TERMINATION_GRACE_MILLISECONDS,
    killGraceMilliseconds = ENCODER_KILL_GRACE_MILLISECONDS,
  } = {},
) {
  signal.throwIfAborted();
  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      let stderr = "";
      const child = spawnEncoder(sourceAudioPath, deliveryAudioPath);
      let abortReason;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        child.removeListener("error", onError);
        child.removeListener("close", onClose);
        callback(value);
      };
      const onAbort = () => {
        abortReason =
          signal.reason ?? new DOMException("Encodage audio annulé", "AbortError");
        void terminateEncoderChild(
          child,
          terminationGraceMilliseconds,
          killGraceMilliseconds,
        ).then(
          () => finish(reject, abortReason),
          () => finish(reject, abortReason),
        );
      };
      const onError = (error) => finish(reject, abortReason ?? error);
      const onClose = (code, childSignal) => {
        if (abortReason !== undefined) {
          finish(reject, abortReason);
          return;
        }
        if (code === 0) {
          finish(resolve);
          return;
        }
        finish(
          reject,
          new Error(
            `Échec de l’encodage WebM/Opus (${childSignal ?? code}). ${stderr.trim()}`,
          ),
        );
      };
      child.stderr.on("data", (chunk) => {
        stderr = `${stderr}${chunk}`.slice(-16_384);
      });
      child.once("error", onError);
      child.once("close", onClose);
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
  } catch (error) {
    await fs.promises.rm(deliveryAudioPath, { force: true });
    throw error;
  }
}

export async function readTtsSegmentEntry(entryPath, validateAlignment) {
  const paths = ttsSegmentEntryPaths(entryPath);
  await fs.promises.access(paths.sourceAudioPath, fs.constants.R_OK);
  const audio = await fs.promises.readFile(paths.audioPath);
  let serialized;
  try {
    serialized = await fs.promises.readFile(paths.alignmentPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {
        audio,
        audioPath: paths.audioPath,
        sourceAudioPath: paths.sourceAudioPath,
        alignment: undefined,
      };
    }
    throw error;
  }

  try {
    const parsed = JSON.parse(serialized);
    const validated = validateAlignment(parsed);
    const alignment = validated === undefined ? parsed : validated;
    return {
      audio,
      audioPath: paths.audioPath,
      sourceAudioPath: paths.sourceAudioPath,
      alignment,
    };
  } catch {
    await fs.promises.rm(paths.alignmentPath, { force: true });
    return {
      audio,
      audioPath: paths.audioPath,
      sourceAudioPath: paths.sourceAudioPath,
      alignment: undefined,
      invalidAlignmentRemoved: true,
    };
  }
}

/**
 * Build a complete immutable entry outside the published namespace, then make
 * the directory visible with one rename. `build` must finish writing audio and
 * its matching optional sidecar before it returns.
 */
export async function publishTtsSegmentEntry(entryPath, signal, build) {
  const temporaryEntryPath =
    `${entryPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const temporaryPaths = ttsSegmentEntryPaths(temporaryEntryPath);
  await fs.promises.mkdir(temporaryEntryPath, { recursive: false });
  try {
    const result = await build(temporaryPaths);
    signal.throwIfAborted();
    try {
      await fs.promises.rename(temporaryEntryPath, entryPath);
      return { published: true, result };
    } catch (error) {
      if (error?.code !== "EEXIST" && error?.code !== "ENOTEMPTY") throw error;
      return { published: false, result };
    }
  } finally {
    await fs.promises.rm(temporaryEntryPath, { recursive: true, force: true });
  }
}

export async function publishTtsSegmentAlignment(entryPath, alignment) {
  const { alignmentPath } = ttsSegmentEntryPaths(entryPath);
  const temporaryPath =
    `${alignmentPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(temporaryPath, JSON.stringify(alignment), {
      flag: "wx",
    });
    await fs.promises.rename(temporaryPath, alignmentPath);
  } finally {
    await fs.promises.rm(temporaryPath, { force: true });
  }
}

export async function removeTtsSegmentEntry(entryPath) {
  await fs.promises.rm(entryPath, { recursive: true, force: true });
}
