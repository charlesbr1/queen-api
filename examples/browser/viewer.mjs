import { QueensPortraitPlayer } from '@cercle/queen-client';
import { createJobClient } from './jobs.mjs';

const $ = id => document.getElementById(id);
const MAX_ARCHIVE_BYTES = 96 * 1024 * 1024;
const activeStates = new Set(['queued', 'running', 'cancelling']);
const pose = new Float64Array(19);
let player;
let activeJob;
let busy = false;

function status(message, error = false) {
  if ($('status').textContent !== message) $('status').textContent = message;
  $('status').toggleAttribute('data-error', error);
}

function updatePose() {
  if (!player || player.playerState === 'faulted') return;
  pose[3] = Number($('yaw').value);
  pose[4] = Number($('pitch').value);
  player.setHeadMotionState(pose);
}

async function openPortrait(source) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'Rendered Queen portrait');
  const nextPlayer = await QueensPortraitPlayer.load(canvas, source, {
    maxBytes: MAX_ARCHIVE_BYTES,
    framesPerSecond: 30,
    onFault() {
      if (canvas.parentNode === $('portrait')) {
        status('The renderer stopped. Open the archive again to reload the portrait.', true);
      }
    },
  });
  const previous = player;
  player = nextPlayer;
  $('portrait').replaceChildren(canvas);
  $('yaw').disabled = false;
  $('pitch').disabled = false;
  updatePose();
  await previous?.dispose();
}

async function task(operation) {
  if (busy) return;
  busy = true;
  $('open').disabled = true;
  $('generate').disabled = true;
  try { await operation(); }
  catch (error) { status(error instanceof Error ? error.message : 'The operation failed.', true); }
  finally {
    activeJob = undefined;
    busy = false;
    $('open').disabled = false;
    $('generate').disabled = false;
    $('cancel').disabled = true;
  }
}

$('archive-form').addEventListener('submit', event => {
  event.preventDefault();
  void task(async () => {
    const archive = $('archive').files[0];
    const makeup = $('makeup').files[0];
    const hair = $('hair').files[0];
    if (!archive || !archive.name.toLowerCase().endsWith('.queen')) throw new Error('Select a .queen archive.');
    if (hair && !makeup) throw new Error('Split portraits require their matching .makeup file.');
    if (archive.size + (makeup?.size ?? 0) + (hair?.size ?? 0) > MAX_ARCHIVE_BYTES) {
      throw new Error('The portrait files exceed 96 MiB.');
    }
    status('Loading portrait…');
    const queen = await archive.arrayBuffer();
    if (makeup) {
      await openPortrait({ queen, makeup: await makeup.arrayBuffer(), ...(hair ? { hair: await hair.arrayBuffer() } : {}) });
    } else {
      await openPortrait({ standalone: queen });
    }
    status('Portrait loaded.');
  });
});

$('job-form').addEventListener('submit', event => {
  event.preventDefault();
  void task(async () => {
    const api = createJobClient($('endpoint').value, $('token').value);
    const photo = $('photo').value;
    if (!photo.startsWith('/')) throw new Error('Enter an absolute image path on the local service.');
    $('token').value = '';
    status('Submitting generation job…');
    let job = await api.submit(photo);
    activeJob = { api, id: job.id };
    $('cancel').disabled = false;
    while (activeStates.has(job.status)) {
      status(job.progress ? `${job.status} · ${job.progress.stage} · ${job.progress.status}` : job.status);
      await new Promise(resolve => setTimeout(resolve, 900));
      job = await api.status(job.id);
    }
    $('cancel').disabled = true;
    if (job.status === 'cancelled') {
      status('Job cancelled.');
      return;
    }
    if (job.status !== 'diagnostic') throw new Error(job.error?.message ?? `Job ended with status ${job.status}.`);
    status('Verifying and opening the generated archive…');
    await openPortrait({ standalone: await api.download(job) });
    status('Generated portrait loaded for review.');
  });
});

$('cancel').addEventListener('click', async () => {
  const job = activeJob;
  if (!job) return;
  $('cancel').disabled = true;
  try { await job.api.cancel(job.id); }
  catch (error) {
    if (activeJob === job) {
      status(error instanceof Error ? error.message : 'Cancellation failed.', true);
      $('cancel').disabled = false;
    }
  }
});

$('yaw').addEventListener('input', updatePose);
$('pitch').addEventListener('input', updatePose);
window.addEventListener('pagehide', event => {
  if (!event.persisted) void player?.dispose().catch(() => {});
});
