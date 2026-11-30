import crypto from "node:crypto";
import fs from "node:fs";

import { ttsSegmentEntryPaths } from "./tts-segment-entry.js";

function isRenameConflict(error) {
  return error?.code === "EEXIST" || error?.code === "ENOTEMPTY";
}

async function isCompleteEntry(entryPath) {
  const { sourceAudioPath, audioPath } = ttsSegmentEntryPaths(entryPath);
  try {
    const [source, delivery] = await Promise.all([
      fs.promises.lstat(sourceAudioPath),
      fs.promises.lstat(audioPath),
    ]);
    return (
      source.isFile() &&
      !source.isSymbolicLink() &&
      source.size > 0 &&
      delivery.isFile() &&
      !delivery.isSymbolicLink() &&
      delivery.size > 0
    );
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function restoreCompleteEntry(quarantinePath, entryPath) {
  try {
    await fs.promises.rename(quarantinePath, entryPath);
    return "restored";
  } catch (error) {
    if (!isRenameConflict(error)) throw error;
    // A concurrent publisher won the canonical path while this complete entry
    // was being inspected. Keep that winner and discard only our duplicate.
    await fs.promises.rm(quarantinePath, { recursive: true, force: true });
    return "replaced";
  }
}

/**
 * Remove stale partial cache debris without unlinking a complete entry that a
 * different process may have published after the caller observed a miss.
 */
export async function recoverOrRemoveIncompleteTtsEntry(entryPath) {
  const quarantinePath =
    `${entryPath}.${process.pid}.${crypto.randomUUID()}.debris`;
  try {
    await fs.promises.rename(entryPath, quarantinePath);
  } catch (error) {
    if (error?.code === "ENOENT") return "absent";
    throw error;
  }

  try {
    if (await isCompleteEntry(quarantinePath)) {
      return await restoreCompleteEntry(quarantinePath, entryPath);
    }
    await fs.promises.rm(quarantinePath, { recursive: true, force: true });
    return "removed";
  } catch (error) {
    // Do not silently strand a potentially valid entry after an inspection
    // failure. Restore it, or preserve both failures for diagnosis.
    try {
      await restoreCompleteEntry(quarantinePath, entryPath);
    } catch (restoreError) {
      throw new AggregateError(
        [error, restoreError],
        "Unable to inspect or restore the TTS cache entry",
      );
    }
    throw error;
  }
}
