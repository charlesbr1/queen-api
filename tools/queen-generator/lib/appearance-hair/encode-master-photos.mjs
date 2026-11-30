import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileRecord, readJson} from '../photo-pipeline/lib/files.mjs';
import {PHOTO_WATERMARK, verifyMinimumPhotoWatermark} from '../portrait-build/runtime-images.mjs';

export async function encodeHairMasterPhotos(charts, {manifest, directory, python}) {
  if (!manifest || !python || !charts.length) throw Error('Hair authoring requires a lossless texture manifest, the image runtime and a photographic chart');
  const {value, record} = await readJson(path.resolve(manifest));
  if (value.schema !== 'queen.texture-masters.v1' || !Array.isArray(value.textures)) throw Error('Invalid texture master manifest');
  const images = [];
  for (const chart of charts) {
    const master = value.textures.find(row => row.key === chart.key && row.deliverySha256 === chart.deliverySha256 && row.role === 'photo');
    if (!master || !/^[a-z0-9-]+\.png$/.test(master.file) || JSON.stringify(master.size) !== JSON.stringify(chart.size)) {
      throw Error('Missing registered PNG master for reviewed hair chart ' + chart.key);
    }
    const source = path.resolve(path.dirname(record.path), master.file);
    await fileRecord(source, {expected: master});
    const sourceCopy = path.join(directory, chart.key + '.png');
    const alphaReference = path.join(directory, chart.key + '.reviewed.webp');
    await fs.copyFile(source, sourceCopy);
    await fileRecord(sourceCopy, {expected: master});
    await fs.writeFile(alphaReference, chart.reviewedBytes, {flag: 'wx'});
    images.push({key: chart.key, role: 'photo', source: sourceCopy, pngMaster: true, alphaReference, output: path.join(directory, chart.key + '.webp')});
  }
  const request = path.join(directory, 'request.json'), report = path.join(directory, 'report.json');
  await fs.writeFile(request, JSON.stringify({mode: 'webp90', strictWebp90: true, watermark: PHOTO_WATERMARK, images, report}), {flag: 'wx'});
  const encoder = path.resolve(import.meta.dirname, '../portrait-build/python/encode_runtime_images.py');
  await promisify(execFile)(python, [encoder, request], {
    env: {...process.env, HF_HUB_OFFLINE: '1', PYTHONDONTWRITEBYTECODE: '1'}, timeout: 1200000,
  });
  const reports = JSON.parse(await fs.readFile(report));
  const encoded = await Promise.all(images.map(async row => ({...row, bytes: await fs.readFile(row.output)})));
  verifyMinimumPhotoWatermark(encoded, reports, '.hair');
  await fileRecord(record.path, {expected: record});
  return {images: new Map(encoded.map(row => [row.key, row.bytes])), masterManifest: record, reports};
}
