"""Bind source phonemes/graphemes to actual encoded PTS and native oral crops.

Offline QA only: no inference, resampling, interpolation, audio gain or retiming.
Native selection/audio oracles are retained from the previously reviewed bound
occurrence decoder; the source run, corpus and matrices are now explicit inputs.
"""
from pathlib import Path
import argparse,bisect,hashlib,json,math,os,subprocess
import numpy as np
from PIL import Image,ImageDraw,ImageFont
from scipy.signal import correlate
from scipy.io import wavfile
FFMPEG=None
FFPROBE=None
CROP=None

def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def record(file):
    file = Path(file).resolve()
    data = file.read_bytes()
    return dict(path=str(file), sha256=sha(data), bytes=len(data))


def verify(file, expected):
    actual = record(file)
    require(actual['sha256'] == expected['sha256'] and
            ('bytes' not in expected or actual['bytes'] == expected['bytes']), 'Input hash/size changed: ' + str(file))
    return actual


def local(root, name):
    require(isinstance(name, str) and name and not Path(name).is_absolute() and '..' not in Path(name).parts,
            'Relative capture entry required')
    file = root / name
    require(not any(p.is_symlink() for p in [file, *file.parents]), 'Capture symlink refused')
    require(file.resolve().is_relative_to(root.resolve()), 'Capture entry escaped directory')
    return file


def read(file):
    return json.loads(Path(file).read_text())


def write(file, value):
    with Path(file).open('x') as handle:
        json.dump(value, handle, indent=2, ensure_ascii=False, allow_nan=False)
        handle.write('\n')


def run(args, timeout=45):
    return subprocess.run(args, capture_output=True, check=True, timeout=timeout)


def decode_audio(file):
    result = run([FFMPEG, '-v', 'error', '-nostdin', '-i', str(file), '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'])
    samples = np.frombuffer(result.stdout, dtype=np.float32).astype(np.float64)
    require(len(samples) > 0 and np.isfinite(samples).all(), 'Invalid decoded audio')
    return samples, result.stderr.decode()


def audio_presentation_clock(parsed):
    """Describe decoded audio PTS without inserting silence or moving samples."""
    streams, frames = parsed.get('streams', []), parsed.get('frames', [])
    require(len(streams) == 1 and len(frames) > 0, 'Decoded audio stream and frames required')
    rate = int(streams[0]['sample_rate'])
    require(rate > 0, 'Positive decoded audio sample rate required')
    pts = [float(f['best_effort_timestamp_time']) for f in frames]
    counts = [int(f['nb_samples']) for f in frames]
    require(all(math.isfinite(t) for t in pts) and all(n > 0 for n in counts), 'Invalid decoded audio PTS/samples')
    require(all(b > a for a, b in zip(pts, pts[1:])), 'Decoded audio PTS are not strictly increasing')
    errors = [1000 * (pts[i+1] - pts[i] - counts[i]/rate) for i in range(len(pts)-1)]
    return dict(firstDecodedPTSSeconds=pts[0], lastDecodedPTSSeconds=pts[-1],
        sampleRate=rate, decodedFrames=len(frames), decodedSamples=sum(counts),
        minimumFrameGapErrorMs=min(errors, default=0), maximumFrameGapErrorMs=max(errors, default=0),
        concatenatedDurationSeconds=sum(counts)/rate,
        presentationSpanSeconds=pts[-1]+counts[-1]/rate-pts[0])


def probe_audio_clock(file):
    result = run([FFPROBE, '-v', 'error', '-select_streams', 'a:0', '-show_frames', '-show_streams',
        '-show_entries', 'frame=best_effort_timestamp_time,nb_samples:stream=sample_rate', '-of', 'json', str(file)])
    return dict(**audio_presentation_clock(json.loads(result.stdout)), decoderWarnings=result.stderr.decode())


def presentation_audio_lag(raw_lag_ms, source_origin_seconds, capture_origin_seconds, declared_offset_ms):
    values = [raw_lag_ms, source_origin_seconds, capture_origin_seconds, declared_offset_ms]
    require(all(math.isfinite(v) for v in values), 'Finite audio clock coordinates required')
    origin_delta = 1000 * (capture_origin_seconds - source_origin_seconds)
    lag = raw_lag_ms + origin_delta
    # Media-to-media displacement subtracts the source PTS. The recorder's
    # declared offset instead schedules AudioBuffer sample zero, independent
    # of the original file's timestamp origin. Do not mix those references.
    buffer_start = raw_lag_ms + 1000 * capture_origin_seconds
    return dict(presentationOriginDifferenceMs=origin_delta, presentationAudioLagMs=lag,
        mediaToMediaAudioLagMs=lag, sourceBufferStartInCaptureMs=buffer_start,
        presentationLagMinusRecordedOffsetMs=buffer_start-declared_offset_ms)


def audio_check(source, video, offset_ms, destination):
    x, xerr = decode_audio(source)
    y, yerr = decode_audio(video)
    source_clock, capture_clock = probe_audio_clock(source), probe_audio_clock(video)
    lag = int(np.argmax(correlate(y, x, method='fft'))) - len(x) + 1
    a, b = max(0, -lag), max(0, lag)
    count = min(len(x) - a, len(y) - b)
    require(count > 0, 'No common recorded audio interval')
    xx, yy = x[a:a+count], y[b:b+count]
    source_wave, capture_wave = destination / 'source-decoded16.wav', destination / 'capture-decoded16.wav'
    wavfile.write(source_wave, 16000, x.astype('<f4'))
    wavfile.write(capture_wave, 16000, y.astype('<f4'))
    def signal(values):
        return dict(frames=len(values), seconds=len(values)/16000, peak=float(np.max(np.abs(values))),
            rms=float(np.sqrt(np.mean(values*values))), dcMean=float(np.mean(values)),
            samplesAtOrAboveFullScale=int(np.sum(np.abs(values)>=1)),
            last250msRms=float(np.sqrt(np.mean(values[-4000:]*values[-4000:]))),
            pcmFloat32LEsha256=sha(values.astype('<f4').tobytes()))
    return dict(sourceDecodedFrames=len(x), captureDecodedFrames=len(y), sampleRate=16000,
        audioLagMs=lag / 16, recordedAudioStartOffsetMs=offset_ms,
        lagMinusRecordedOffsetMs=lag / 16 - offset_ms,
        rawLagClock='concatenated-decoded-PCM-buffers-without-presentation-origin',
        sourceAudioClock=source_clock, captureAudioClock=capture_clock,
        **presentation_audio_lag(lag/16, source_clock['firstDecodedPTSSeconds'],
            capture_clock['firstDecodedPTSSeconds'], offset_ms),
        presentationLagPolicy='Media displacement=PCM-lag+capturePTS-sourcePTS; recorder residual=PCM-lag+capturePTS-declared-buffer-start-offset',
        presentationLagLimitation='Estimate from concatenated PCM; frame timestamp gaps/jitter reported separately. No perceptual synchrony or frame selection adjustment.',
        normalizedCorrelation=float(np.dot(xx, yy) / max(1e-12, np.linalg.norm(xx) * np.linalg.norm(yy))),
        overlapFraction=count / len(x), sourceWarnings=xerr, captureWarnings=yerr,
        sourceSignal=signal(x), captureSignal=signal(y), sourceDecodedAudio=record(source_wave), captureDecodedAudio=record(capture_wave),
        audioProcessing='Decode actual source/capture at mono 16kHz float32 for comparison only; no filtering, gain change or time shift.',
        frameRetimingApplied=False, perceptualSynchronyAccepted=False, subjectiveListening=False)


def timestamps(video, report):
    result = run([FFPROBE, '-v', 'error', '-select_streams', 'v:0', '-show_frames', '-show_entries',
                  'frame=best_effort_timestamp_time,width,height', '-of', 'json', str(video)])
    frames = json.loads(result.stdout)['frames']
    pts = [float(frame['best_effort_timestamp_time']) for frame in frames]
    duration, offset = report['audioDuration'], report['audioStartOffsetMs']
    require(math.isfinite(duration) and duration > 0 and math.isfinite(offset) and 0 <= offset <= 1000,
            'Invalid recorded audio clock')
    require(2 <= len(pts) <= duration * 180 + 180 and all(math.isfinite(t) and t >= 0 for t in pts), 'Invalid encoded frame count/PTS')
    require(all(b > a for a, b in zip(pts, pts[1:])), 'Encoded PTS are not strictly increasing')
    require(all(frame['width'] == 768 and frame['height'] == 768 for frame in frames), 'Native 768px capture required')
    gaps = [b-a for a, b in zip(pts, pts[1:])]
    excessive = any(gap - .2 > 2 * np.finfo(float).eps * max(1, abs(a), abs(b)) for gap, a, b in zip(gaps, pts, pts[1:]))
    coverage = pts[0] <= .1 and pts[-1] >= duration + offset / 1000
    check = dict(technicalEncodedTimingPassed=coverage and len(pts) >= duration * 10 and not excessive,
        frames=len(pts), maximumEncodedGapMs=max(gaps) * 1000, coverage=coverage,
        sameExistingTimingLimits=True, decoderWarnings=result.stderr.decode(), visualAccepted=False)
    return pts, check


def select_occurrence(occurrence, pts, offset):
    start = occurrence['time']['startSeconds'] + offset
    end = occurrence['time']['endSeconds'] + offset
    middle = (start + end) / 2
    before = bisect.bisect_left(pts, start) - 1
    after = bisect.bisect_right(pts, end)
    nearest = bisect.bisect_left(pts, middle)
    candidates = [i for i in [nearest-1, nearest] if 0 <= i < len(pts)]
    middle_index = min(candidates, key=lambda i: (abs(pts[i]-middle), i))
    selected = []
    for position, index, target in [('before', before, start), ('middle', middle_index, middle), ('after', after, end)]:
        available = 0 <= index < len(pts)
        index = min(len(pts)-1, max(0, index))
        selected.append(dict(position=position, index=index, ptsSeconds=pts[index],
            sourceAudioSeconds=pts[index]-offset, requestedEncodedSeconds=target,
            signedErrorMs=(pts[index]-target)*1000, requestedSideAvailable=available,
            withinAlignedPhoneInterval=start <= pts[index] <= end))
    return dict(id=occurrence['id'], occurrenceIndex=occurrence['occurrenceIndex'],
        wordIndex=occurrence['wordIndex'], phoneIndexInWord=occurrence['phoneIndexInWord'],
        word=occurrence['alignedWord'], phone=occurrence['phone']['symbol'],
        sourceTime=occurrence['time'], encodedPhoneInterval=[start, end],
        grapheme=occurrence['grapheme'], graphemeUncertainty=occurrence['graphemeUncertainty'],
        pronunciationCaution=occurrence.get('pronunciationCaution'), context=occurrence['context'],
        articulation=occurrence['articulation'],
        actualFramesInsidePhone=bisect.bisect_right(pts,end)-bisect.bisect_left(pts,start),
        middleFrameInsidePhone=selected[1]['withinAlignedPhoneInterval'], selections=selected,
        visualVerdict=None, audioListened=False, visualAccepted=False)


def contact_pages(destination, phrase, rows, frames):
    paths = []
    font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 13)
    width,height=CROP[2]-CROP[0],CROP[3]-CROP[1]
    cell_width,row_height=width+9,height+68
    # Sixteen occurrences per page; pixels are never resized. The supplied
    # crop is subject data, not a face location compiled into this QA tool.
    for first in range(0, len(rows), 16):
        page = rows[first:first+16]
        board = Image.new('RGB', (cell_width*6, 42 + min(len(page),8)*row_height), (34, 31, 40))
        draw = ImageDraw.Draw(board)
        draw.text((6, 5), phrase['id'] + ' | encoded real frames | no visual verdict', font=font, fill='white')
        for line, row in enumerate(page):
            top = 42 + (line%8)*row_height
            left = (line//8)*cell_width*3
            begin, end = row['sourceTime']['startSeconds'], row['sourceTime']['endSeconds']
            label = f"{row['occurrenceIndex']:03d} | {row['word']} | /{row['phone']}/ | audio {begin:.4f}-{end:.4f}s"
            draw.text((left+6, top), label, font=font, fill='white')
            for column, selected in enumerate(row['selections']):
                x = left+column*cell_width
                with Image.open(frames[selected['index']]['path']) as image:
                    require(image.size == (width, height), 'Native mouth crop size changed')
                    board.paste(image.convert('RGB'), (x, top+24))
                mark = '' if selected['position'] != 'middle' or row['middleFrameInsidePhone'] else ' * outside phone'
                draw.text((x+3, top+height+28), f"{selected['position']} #{selected['index']}{mark}", font=font, fill='white')
                draw.text((x+3, top+height+45), f"PTS {selected['ptsSeconds']:.4f}s | delta {selected['signedErrorMs']:+.1f}ms", font=font, fill='white')
        file = destination / f'contact-{first//16:02d}.png'
        board.save(file)
        paths.append(record(file))
    return paths



def safe_file(file, root):
    file = Path(file)
    require(file.is_absolute() and file.is_relative_to(root), 'Source escaped the declared project')
    require(not any(p.is_symlink() for p in [file, *file.parents]), 'Source symlink refused')
    require(file.is_file() and file.resolve().is_relative_to(root), 'Bound source is missing or escaped project')
    return file.resolve()


def requested_contexts(ids, phrases, contexts):
    # The26-phrase catalogue can be captured as22 main phrases plus4
    # supplements. Bind each actual requested set without inventing a merged
    # run or recapturing media merely to fit the QA tool's old scope.
    require(ids and len(ids)==len(set(ids)) and set(ids)<=set(phrases),
            'Unique requested corpus subset required')
    require(set(o['phraseId'] for o in contexts.values())<=set(phrases),
            'Unknown context phrase')
    selected = {k: o for k, o in contexts.items() if o['phraseId'] in ids}
    require(set(o['phraseId'] for o in selected.values())==set(ids),
            'Context phrase set differs')
    return selected


def main(args):
    global FFMPEG, FFPROBE, CROP
    root, write_root = args.source_root.resolve(), args.write_root.resolve()
    require(os.environ.get('QUEEN_OFFLINE_STAGE_ROOT') == str(write_root), 'Explicit native offline scope required')
    output, input_dir = args.output.resolve(), args.input_run.resolve()
    require(output.is_relative_to(write_root) and not output.exists(), 'Fresh output inside the native write scope required')
    require(input_dir.is_relative_to(root), 'Source review outside project')
    x,y,width,height=args.crop
    require(x>=0 and y>=0 and 64<=width<=512 and 64<=height<=512 and x+width<=768 and y+height<=768,
            'Explicit native crop must fit the 768px capture and the bounded review sheet')
    CROP=[x,y,x+width,y+height]
    FFMPEG, FFPROBE = str(args.ffmpeg.resolve()), str(args.ffprobe.resolve())
    decoder_records = [record(FFMPEG), record(FFPROBE)]
    run_file, catalogue_file = safe_file(input_dir/'run.json', root), safe_file(args.catalogue.resolve(), root)
    state, catalogue = read(run_file), read(catalogue_file)
    require(state['schema']=='queen.autonomy-review-run.v1' and state['finished'] is True and len(state['tasks'])==1, 'One closed bound review required')
    task = state['tasks'][0]
    require(state.get('captureScope') in ('diction-only', 'complete-review'), 'Explicit captured diction scope required')
    phrases = {p['id']: p for p in catalogue['phrases']}
    ids = state['requestedPhraseIds']
    require(ids and len(ids)==len(set(ids)) and set(ids)<=set(phrases), 'Unique requested corpus subset required')
    require(state['dictionCorpus']['catalogue']==record(catalogue_file), 'Recorded catalogue differs')
    archive = state['evaluatedResult']['archive']
    verify(safe_file(archive['path'],root),archive)
    reader = state['candidateBinding']['client'] if task.get('reader')=='candidate' else state['client']
    verify(safe_file(reader['path'],root),reader)
    require(task['sha256']==archive['sha256'] and task['clientSha256']==reader['sha256'], 'Reader/archive identity differs')
    contexts = {}; matrix_records = []
    for path in args.context_matrix:
        path = safe_file(path.resolve(),root); matrix = read(path); matrix_records.append(record(path))
        require(isinstance(matrix.get('occurrences'),list), 'Explicit source occurrence rows required')
        for row in matrix['occurrences']:
            require(row['id'] not in contexts, 'Duplicate source occurrence')
            contexts[row['id']] = row
    contexts = requested_contexts(ids, phrases, contexts)
    videos = {v['phrase']:v for v in state['videos']}
    require(len(videos)==len(state['videos']) and set(videos)==set(ids), 'Missing or duplicate captured phrase')
    inputs = [record(run_file),record(catalogue_file),archive,reader,*matrix_records,*decoder_records,record(__file__)]
    output.mkdir(); reports = []
    frozen_tool=output/'encoded-phone-occurrences.py'
    with frozen_tool.open('xb') as stream:stream.write(Path(__file__).read_bytes())
    for pid in ids:
        phrase, captured = phrases[pid], videos[pid]
        video = safe_file(captured['file'],root); require(video.is_relative_to(input_dir), 'Video escaped its source review')
        clip_record = verify(video,captured); report_file = safe_file(str(video)+'.json',root); report = read(report_file); report_record = record(report_file)
        require(report['phrase']==pid and report['runId']==state['runId'] and report['archiveSha256']==archive['sha256'] and report['clientSha256']==reader['sha256'] and report['media']['sha256']==clip_record['sha256'] and report['media']['bytes']==clip_record['bytes'], 'Clip/report identity differs')
        audio_file = safe_file(Path(root,phrase['audio']['file']),root); alignment_file = safe_file(Path(root,phrase['alignment']['file']),root)
        audio_record, alignment_record = verify(audio_file,phrase['audio']),verify(alignment_file,phrase['alignment'])
        require(report['audioSha256']==audio_record['sha256'] and report['alignmentSha256']==alignment_record['sha256'], 'Captured speech source differs')
        alignment = read(alignment_file)
        require(alignment['sampleRate']==16000 and alignment['audioSha256']==audio_record['sha256'] and alignment['transcriptSha256']==sha(phrase['transcript'].encode()) and alignment['decodedFrames']==phrase['pcm16kFrames'], 'Alignment source/duration differs')
        flat = [(wi,pi,w,p) for wi,w in enumerate(alignment['words']) for pi,p in enumerate(w['phones'])]
        rows = []
        for index,(wi,pi,word,phone) in enumerate(flat):
            key = pid+':'+str(index).zfill(3); o = contexts.get(key)
            require(o is not None and o['phraseId']==pid and o['phrase']==phrase['transcript'] and o['wordIndex']==wi and o['phoneIndexInWord']==pi and o['phone']['symbol']==phone['symbol'], 'Occurrence identity differs from source alignment')
            t = o.get('time',o.get('phone'))
            require(t['startSample']==phone['startSample'] and t['endSample']==phone['endSample'] and 0<=t['startSample']<t['endSample']<=alignment['decodedFrames'], 'Occurrence timing differs')
            if 'time' in o:
                require(abs(t['startSeconds']-t['startSample']/16000)<1e-9 and abs(t['endSeconds']-t['endSample']/16000)<1e-9, 'Source seconds differ')
            else:
                require(abs(o['startSeconds']-t['startSample']/16000)<1e-9 and abs(o['endSeconds']-t['endSample']/16000)<1e-9, 'Supplement seconds differ')
            g = o.get('grapheme')
            if g:
                require(phrase['transcript'][g['startOffset']:g['endOffset']]==g['text'], 'Exact grapheme attribution differs')
                require(not any(k in g for k in ['startSample','endSample','startSeconds','endSeconds']), 'Invented grapheme timing refused')
            normalized = dict(o)
            normalized.update(occurrenceIndex=index,alignedWord=word['text'],time=dict(startSample=t['startSample'],endSample=t['endSample'],sampleRate=16000,startSeconds=t['startSample']/16000,endSeconds=t['endSample']/16000),graphemeUncertainty=o.get('graphemeUncertainty'),context=o.get('context',dict(previous=None,next=None,source='supplement-context-not-reconstructed')))
            rows.append(normalized)
        require(len(rows)==len([o for o in contexts.values() if o['phraseId']==pid]), 'Unclaimed source occurrence')
        group = 'main22' if pid.startswith('diction-') else 'supplement'
        destination = output/group/pid; destination.mkdir(parents=True)
        pts, encoded = timestamps(video,report)
        selected_rows = [select_occurrence(o,pts,report['audioStartOffsetMs']/1000) for o in rows]
        selected = sorted({s['index'] for o in selected_rows for s in o['selections']})
        require(len(selected)<=900, 'Decoded selection budget exceeded')
        expression = '+'.join('eq(n'+chr(92)+',%d)'%index for index in selected)
        decoded = run([FFMPEG,'-hide_banner','-loglevel','error','-nostdin','-n','-i',str(video),'-map','0:v:0','-vf','select='+expression+f',format=rgb24,crop={width}:{height}:{x}:{y}:exact=1','-fps_mode','passthrough','-start_number','0',str(destination/'frame-%06d.png')])
        files = sorted(destination.glob('frame-*.png')); require(len(files)==len(selected), 'Decoded image count differs')
        frames = {index:record(file) for index,file in zip(selected,files)}
        for row in selected_rows:
            for selection in row['selections']:
                selection['image']=frames[selection['index']];selection['sourceVideoSha256']=clip_record['sha256'];selection['crop']=CROP
        pages = contact_pages(destination,phrase,selected_rows,frames)
        audio_destination=destination/'audio';audio_destination.mkdir()
        audio=audio_check(audio_file,video,report['audioStartOffsetMs'],audio_destination)
        result=dict(schema='queen.encoded-phone-occurrence-review.v2',phraseId=pid,transcript=phrase['transcript'],group=group,clip=clip_record,report=report_record,sourceAudio=audio_record,sourceAlignment=alignment_record,audioStartOffsetMs=report['audioStartOffsetMs'],clockPolicy='Nominal encoded PTS = supplied audio time + declared offset; measured presentation audio lag is reported separately and never retimes or reselects images',occurrenceSelectionClock='declared-audio-start-offset-not-observed-audio-synchrony',encodedTiming=encoded,audioComparison=audio,sourcePts=pts,occurrences=selected_rows,contacts=pages,uniqueDecodedFrames=len(selected),decoderWarnings=decoded.stderr.decode(),sourceChanged=False,visualAccepted=False)
        write(destination/'bindings.json',result)
        reports.append(dict(phraseId=pid,group=group,bindings=record(destination/'bindings.json'),occurrences=len(rows),middleOutsidePhone=sum(not r['middleFrameInsidePhone'] for r in selected_rows),noActualFrameInsidePhone=sum(r['actualFramesInsidePhone']==0 for r in selected_rows),contacts=pages,encodedTiming=encoded,audioComparison=audio))
        inputs.extend([clip_record,report_record,audio_record,alignment_record])
        print(json.dumps(dict(phrase=pid,occurrences=len(rows),frames=len(selected),missing=reports[-1]['noActualFrameInsidePhone'])),flush=True)
    for item in inputs: verify(item['path'],item)
    write(output/'index.json',dict(schema='queen.bound-encoded-occurrence-set.v1',sourceReview=record(run_file),catalogue=record(catalogue_file),contexts=matrix_records,archive=archive,client=reader,decoders=decoder_records,script=record(frozen_tool),toolSource=record(__file__),phrases=reports,mainPhraseCount=sum(r['group']=='main22' for r in reports),supplementPhraseCount=sum(r['group']=='supplement' for r in reports),totalOccurrences=sum(r['occurrences'] for r in reports),noActualFrameInsidePhone=sum(r['noActualFrameInsidePhone'] for r in reports),middleOutsidePhone=sum(r['middleOutsidePhone'] for r in reports),nativeCrop=CROP,frameInterpolation=False,retimingApplied=False,visualAccepted=False,perceptualSynchronyAccepted=False,subjectiveListening=False,limitation='Source intervals are forced-alignment evidence. Missing interior frames remain unresolved observations; neither counts nor signal correlation grant phonetic/visual acceptance.'))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    for name in ['source-root','write-root','input-run','catalogue','output','ffmpeg','ffprobe']:parser.add_argument('--'+name,type=Path,required=True)
    parser.add_argument('--context-matrix',type=Path,action='append',required=True)
    parser.add_argument('--crop',type=int,nargs=4,metavar=('X','Y','WIDTH','HEIGHT'),required=True)
    main(parser.parse_args())
