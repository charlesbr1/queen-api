"""Serial native observation worker, with bounded retries and explicit model ownership.

Only native photographs enter inference. Accepted, rejected and interrupted
attempts remain immutable evidence. Cached photographs are remeasured under the
current policy; an old success flag never grants acceptance.
"""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import signal
import subprocess
import sys
import time
import uuid

from diagnose_retry import corrective_request, retain_measured_support_feedback
from retry_prompts import MAX_ATTEMPTS, prompt_for
import oral_mask
from flux_resident import ResidentFlux
from separate_pose import separate_strategy, qualified_pose
from natural_lip_pose import corrective_pose_request


def no_links(file):
    for part in (file, *file.parents):
        if part.is_symlink():
            raise ValueError('Symlink at observation boundary')


def digest(file):
    no_links(Path(file))
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def record(file):
    return dict(path=str(file), sha256=digest(file), bytes=file.stat().st_size)


def read(file):
    no_links(file)
    return json.loads(file.read_text())


def atomic(file, value):
    no_links(file)
    temp = file.with_name(file.name + '.' + uuid.uuid4().hex + '.tmp')
    with temp.open('x') as handle:
        json.dump(value, handle, indent=2, allow_nan=False)
        handle.write('\n')
        handle.flush()
        import os
        os.fsync(handle.fileno())
    temp.replace(file)


def exact(file, value):
    if file.exists():
        if read(file) != value:
            raise ValueError('Immutable observation recipe changed: ' + file.name)
    else:
        atomic(file, value)


def run(args, folder, label, timeout=300):
    with (folder / (label + '.stdout.log')).open('ab') as stdout, (folder / (label + '.stderr.log')).open('ab') as stderr:
        subprocess.run([str(a) for a in args], stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                       check=True, timeout=timeout)


def verify_record(item):
    file = Path(item['path'])
    if digest(file) != item['sha256'] or file.stat().st_size != item['bytes']:
        raise ValueError('Observation evidence changed: ' + file.name)


def recipe_content_identity(value):
    """Relocation is not a new experiment; code/model bytes and parameters are.

    This key is only for deduplicating already authenticated native requests.
    Original path-bearing receipts remain intact and are still verified before
    any reuse. Unbound paths and every non-record recipe field stay significant.
    """
    if isinstance(value, dict):
        record_keys={'path','sha256','bytes'}
        is_record=(set(value)==record_keys and isinstance(value['path'],str) and
                   isinstance(value['sha256'],str) and len(value['sha256'])==64 and
                   all(c in '0123456789abcdef' for c in value['sha256']) and
                   type(value['bytes']) is int and value['bytes']>0)
        return {k:recipe_content_identity(v) for k,v in value.items() if not(is_record and k=='path')}
    if isinstance(value,list):return [recipe_content_identity(v) for v in value]
    return value


def cached_candidate_limit(config):
    """Explicit replay budget; it never expands the new-photo retry budget."""
    value = config.get('maximumCachedCandidatesPerFrame', 4)
    if type(value) is not int or not 1 <= value <= 16:
        raise ValueError('Cached inspection budget must be an integer from 1 to 16')
    return value


class QualityExhausted(Exception):
    pass


class Observer:
    def __init__(self, config, root):
        self.config, self.root, self.model = config, root, None
        self.reference_measurements = {}
        sys.path.insert(0, str(Path(config['expressionHelper']).parent))
        import generate_expression_views as expression
        self.expression = expression
        self.recipe = expression.generation_recipe()
        if config.get('promptExpansion'):
            from prompt_expansion import validate_config
            validate_config(config['promptExpansion'], self.recipe)
        self.accepted = {}
        self.new_cache = []
        self.summary = dict(schema='queen.qualified-observations.v1', status='running',
                            subject=config['subject'], expectedRoles=len(config['jobs']), visualAccepted=False,
                            maximumNewPhotographsPerFrame=MAX_ATTEMPTS, maximumCachedCandidatesPerFrame=cached_candidate_limit(config), frames=[], current=None)

    @property
    def separate_materials(self):
        return separate_strategy(self.config.get("oralStrategy"))

    def verify_sources(self):
        for item in self.config['sources']:
            verify_record(item)
        verify_record(self.config['source'])

    def mask_source(self, request):
        references = {(j['referenceNode']['image'], j['referenceNode']['sha256'])
            for j in self.config['jobs'] if j['frame']['input'] == request['input']}
        if len(references) != 1:
            raise ValueError('Mouth-mask input needs one authenticated reference photograph')
        image, sha = next(iter(references))
        return oral_mask.source_mapping(self.config['nativePoseMeasurements'], request['input'],
                                        dict(image=image, sha256=sha))

    def verify_mask_sources(self):
        # Discover an unsupported source/geometry relationship before spending
        # inference time. Photographic quality and retry budgets are unchanged.
        self.verify_sources()
        seen = set()
        for job in self.config['jobs']:
            key = json.dumps(job['frame']['input'], sort_keys=True)
            if key not in seen:
                mapping = self.mask_source(job['frame'])
                oral_mask.image(oral_mask.landmarks(self.config['nativePoseMeasurements'],
                                    job['frame']['input']['sha256'], mapping))
                seen.add(key)

    def save(self):
        # A produced photograph remains an acquisition even if measurement
        # subsequently crashes. Legacy component callers only have attempts.
        acquired = [a for f in self.summary['frames'] for a in f.get('acquisitions', f['attempts'])]
        attempts = [a for f in self.summary['frames'] for a in f['attempts']]
        self.summary['inferenceSeconds'] = sum(a.get('seconds', 0) for a in acquired if not a['cache'])
        new_hashes = {a['evidence']['image']['sha256'] for a in acquired if not a['cache']}
        cached_times = {a['evidence']['image']['sha256']: a.get('seconds', 0)
                        for a in acquired if a['cache'] and a['evidence']['image']['sha256'] not in new_hashes}
        self.summary['cachedInferenceSeconds'] = sum(cached_times.values())
        self.summary['generatedPhotographs'] = sum(not a['cache'] for a in acquired)
        self.summary['qualificationCompletedPhotographs'] = len(attempts)
        self.summary['photographsAwaitingQualification'] = len(acquired) - len(attempts)
        self.summary['uniqueObservedNativePhotographs'] = len({a['evidence']['image']['sha256'] for a in acquired})
        expansions = [p for f in self.summary['frames'] for p in f.get('promptExpansions', [])]
        self.summary['rejectedCaptionsBeforePhotography'] = sum(len(f.get('captionRefusals', [])) for f in self.summary['frames'])
        self.summary['generatedCaptions'] = sum(p['origin'] == 'generated' for p in expansions)
        self.summary['captionInferenceSeconds'] = sum(p['seconds'] for p in expansions if p['origin'] == 'generated')
        self.summary['acceptedObservations'] = len(self.accepted)
        if self.separate_materials:
            self.summary['oralStrategy'] = self.config['oralStrategy']
            self.summary['materialStatus'] = 'pending-independent-acquisition'
            self.summary['publicationReady'] = False
        accepted_native = len({d['rows'][1]['rgb']['sha256'] for d in self.accepted.values()})
        self.summary['uniqueAcceptedNativePhotographs'] = accepted_native
        self.summary['uniqueNativePhotographs'] = accepted_native  # Existing output contract.

        atomic(self.root / 'quality-report.json', self.summary)
        # This portable inventory contains authentic receipt references, not
        # rewritten receipts or transferred acceptance. Every future run must
        # independently qualify these photos under its current code and policy.
        receipts = list(reversed(self.new_cache)) + self.config.get('cacheReceipts', [])
        seen, unique = set(), []
        for item in receipts:
            key = (item['kind'], item['receipt']['sha256'])
            if key not in seen:
                unique.append(item);seen.add(key)
        atomic(self.root/'photo-cache.json', dict(schema='queen.oral-photo-cache.v1', receipts=unique[:512]))

    @contextmanager
    def acquisition_phase(self, receipt, report, phase):
        """Keep technical failures distinct from photographic quality refusals."""
        try:
            yield
        except BaseException as error:
            message = str(error)
            cancelled = isinstance(error, KeyboardInterrupt)
            kind = ('cancelled' if cancelled else 'backend-allocation-failure'
                    if 'out of memory' in message.lower() else 'photographic-runtime-failure')
            report.update(status='interrupted' if cancelled else 'error',
                          error=dict(kind=kind, phase=phase, type=type(error).__name__, message=message[:2000]))
            atomic(receipt, report)
            self.summary['failedAcquisition'] = record(receipt)
            self.summary['status'] = report['status']
            if self.summary.get('current'):
                self.summary['current']['status'] = report['status']
            self.save()
            raise

    def photograph(self, request, manifest, native, recipe=None):
        expression = self.expression
        recipe = recipe or self.recipe
        oral_mask.validate_recipe(recipe)
        flux3 = recipe.get('backend') in ('diffusers-flux3-distilled-v1', 'mflux-flux3-distilled-v1')
        if not flux3 and recipe['model'] != 'AbstractFramework/flux.2-klein-4b-4bit':
            raise ValueError('Alternative photographic models require an explicit acquisition driver')
        expression.validate_manifest(manifest)
        receipt = native / 'receipt.json'
        native.mkdir(exist_ok=True)
        if receipt.exists():
            report, cached = expression.cached_frames(native, recipe, manifest)
            if request['id'] in cached:
                oral_mask.verify_frame(cached[request['id']],recipe)
                return cached[request['id']], False
        else:
            report = dict(schema='queen.face.expression-generation.v1', recipe=recipe,
                rootPhoto=manifest['rootPhoto'], frames=[], posedGuideUsed=False,
                targetPackUsed=False, visualAccepted=False, expressionCoordinatesAreMeasured=False)
        if not flux3 and version('mlx-gen') != expression.fixed.MODEL_PACKAGE_VERSION:
            raise RuntimeError('Pinned mlx-gen version required')
        # A crash between image save and receipt commit leaves no trusted frame.
        # Retain that orphan for diagnosis, then regenerate the same bounded slot.
        file = native / (request['id'] + '.png')
        if file.exists():
            file.rename(native / ('interrupted-' + uuid.uuid4().hex + '.png'))
        report.update(status='running', manifestSha256=digest(native.parent / 'request.json'))
        atomic(receipt, report)
        mode = recipe['inputMode']
        edit_mask = None
        if mode == oral_mask.MASK_MODE:
            geometry = self.config['nativePoseMeasurements']
            mapping = self.mask_source(request)
            mask = oral_mask.image(oral_mask.landmarks(geometry,request['input']['sha256'], mapping))
            mask_file = native/'mouth-mask.png'
            no_links(mask_file)
            if mask_file.exists():
                from PIL import Image
                with Image.open(mask_file) as previous:
                    if previous.mode != 'L' or previous.size != mask.size or previous.tobytes() != mask.tobytes():
                        raise ValueError('Interrupted mouth mask changed')
            else:
                mask.save(mask_file)
            edit_mask = dict(method=oral_mask.MASK_METHOD,mask=record(mask_file),geometry=geometry)
            if mapping is not None:
                edit_mask['sourceMapping'] = mapping
        with self.acquisition_phase(receipt, report, 'load-model'):
            if self.model is None:
                if flux3:
                    import photographic_backend
                    self.model = photographic_backend.load_model(recipe)
                else:
                    self.model = ResidentFlux(expression.fixed.cached_model_snapshot())
        started = time.perf_counter()
        input_args = (dict(image_path=Path(request['input']['path']),mask_path=mask_file) if edit_mask else
                      dict(image_paths=[Path(request['input']['path'])]))
        detail = None
        if recipe.get('detailMethod'):
            import oral_detail
            from PIL import Image
            source = oral_detail.source_image(Path(request['input']['path']))
            box, crop, crop_mask = oral_detail.inputs(source, mask)
            detail_input, detail_mask = native/'detail-input.png', native/'detail-mask.png'
            for target, pixels in ((detail_input, crop), (detail_mask, crop_mask)):
                no_links(target)
                if target.exists():
                    with Image.open(target) as previous:
                        if previous.mode != pixels.mode or previous.size != pixels.size or previous.tobytes() != pixels.tobytes():
                            raise ValueError('Interrupted detail inputs changed')
                else:
                    pixels.save(target)
            detail = dict(method=oral_detail.METHOD, bounds=box, input=record(detail_input), mask=record(detail_mask))
            input_args = dict(image_path=detail_input, mask_path=detail_mask)
        with self.acquisition_phase(receipt, report, 'generate-and-save'):
            result = self.model.generate_image(masked=bool(edit_mask), seed=recipe['seed'], prompt=request['prompt'],
                **input_args, num_inference_steps=recipe['steps'],
                width=768, height=768, guidance=recipe['guidance'],
                scheduler=recipe['scheduler'], canvas_policy=recipe['canvasPolicy'])
            if detail is None:
                result.save(path=file, overwrite=False)
            else:
                raw = native/('detail-generated-'+uuid.uuid4().hex+'.png')
                result.save(path=raw, overwrite=False)
                detail['generated'] = record(raw)
                with Image.open(raw) as generated:
                    oral_detail.compose(source, mask, generated).save(file)
                edit_mask['detail'] = detail
        frame = dict(**request, rgb=str(file), sha256=digest(file),
            requestKey=expression.request_key(recipe, manifest['rootPhoto'], request),
            seconds=time.perf_counter()-started)
        if edit_mask:
            frame['editMask'] = edit_mask
        oral_mask.verify_frame(frame,recipe)
        report.update(status='complete', frames=[frame])
        atomic(receipt, report)
        return frame, True

    def candidates(self, job):
        seen, candidates = set(), []
        cache_limit = cached_candidate_limit(self.config)
        self.cached_request_evidence = {}
        entries = list(reversed(self.new_cache)) + self.config.get('cacheReceipts', [])
        if job['kind'] in ('mandible', 'floor'):
            measured = self.accepted.get('grid-' + job['angle'] + '-neutral-open')
            if measured:
                entries.insert(0, dict(kind='grid', receipt=measured['generationReceipt']))
        for entry in entries:
            # A neutral-open photo at this exact native angle may supply the
            # lower arch or floor too. Each material role is qualified anew.
            shared_material = job['kind'] in ('mandible', 'floor') and entry['kind'] == 'grid'
            if entry['kind'] != job['kind'] and not shared_material:
                continue
            verify_record(entry['receipt'])
            receipt = Path(entry['receipt']['path'])
            native = receipt.parent
            report = read(receipt)
            if report.get('rootPhoto', {}).get('sha256') != self.config['rootPhoto'].get('sha256'):
                raise ValueError('Cached observation belongs to another source')
            if report.get('status') != 'complete':
                raise ValueError('Only completed native photo receipts may be cached')
            candidate_id = job['angle'] + '-neutral-open' if shared_material else job['frame']['id']
            frame = next((f for f in report['frames'] if f['id'] == candidate_id), None)
            if frame is None:
                continue
            # Same original, but a replaced angular view needs new photographs.
            # Identical bytes in a fresh job retain their original provenance.
            if frame['input']['sha256'] != job['frame']['input']['sha256'] or frame['expression'] != job['frame']['expression']:
                continue
            request = {k:frame[k] for k in ('id','input','expression','prompt')}
            full = dict(schema='queen.face.expression-input.v1', rootPhoto=report['rootPhoto'],
                        frames=[{k:f[k] for k in ('id','input','expression','prompt')} for f in report['frames']])
            self.expression.validate_manifest(full)
            self.expression.cached_frames(native, report['recipe'], full)
            oral_mask.verify_frame(frame,report['recipe'])
            image_evidence = record(Path(frame['rgb']))
            key = self.candidate_key(request,report['recipe'])
            proof = dict(receipt=entry['receipt'], image=image_evidence)
            if entry.get('promptExpansion'):
                # Preserve the originating caption, not a new expansion under
                # the current recipe. Qualification still measures this photo.
                verify_record(entry['promptExpansion'])
                proof['promptExpansion'] = entry['promptExpansion']
            known = self.cached_request_evidence.setdefault(key, proof)
            if proof.get('promptExpansion') and known['image'] == image_evidence:
                known.setdefault('promptExpansion', proof['promptExpansion'])
            if key not in seen:
                seen.add(key)
                if len(candidates) < cache_limit:
                    candidates.append((request, frame, native, report['recipe']))
            # Even beyond the inspection budget, remember known requests so
            # a previously generated photo never triggers duplicate inference.
        if self.config.get('cachedOnly', False):
            return candidates
        for attempt in range(MAX_ATTEMPTS):
            request = dict(job['frame'], prompt=prompt_for(job, attempt))
            recipe = oral_mask.recipe_for(self.recipe,job,attempt)
            # The diagnostic can change this prompt and recipe. Keep all four
            # bounded slots until observe() deduplicates the effective request;
            # pruning the uncorrected request here can erase a novel remedy.
            candidates.append((request, None, None, recipe))
        return candidates

    def candidate_key(self, request, recipe=None):
        # Only for deduplicating inference. Authentic native request keys are
        # still checked by cached_frames against the verbatim receipt above.
        return json.dumps(dict(recipe=recipe_content_identity(recipe or self.recipe), root=self.config['rootPhoto'].get('sha256'),
            input=request.get('input', {}).get('sha256'), id=request['id'],
            expression=request['expression'], prompt=request['prompt']), sort_keys=True)

    def measure(self, job, folder, manifest, native):
        exact(folder / 'request.json', manifest)
        exact(folder / 'plan.json', dict(referenceNode=job['referenceNode']))
        destination = folder / 'measurement'
        result = destination / 'measurements.json'
        rejection = destination / 'rejection.json'
        if not result.exists() and not rejection.exists():
            if destination.exists():
                destination.rename(folder / ('interrupted-measurement-' + uuid.uuid4().hex))
            reference = self.reference_measurements.get(job['referenceNode']['sha256'])
            if reference:
                verify_record(reference)
            reuse = ['--reference-measurement', reference['path'], '--reference-measurement-sha256', reference['sha256']] if reference else []
            run([self.config['pythonMeasure'], self.config['measureHelper'],
                '--manifest', folder/'request.json', '--plan', folder/'plan.json',
                '--images', native, '--output', destination, '--model', self.config['model'],
                '--vision', self.config['vision'], '--runtime-cache', self.root/'.measurement-cache',
                '--allow-partial', *reuse], folder, 'measurement')
        if rejection.exists():
            return None, read(rejection)
        data = read(result)
        if len(data['rows']) != 2:
            raise ValueError('Incomplete per-observation measurement')
        for key in ('manifest', 'generationReceipt', 'model', 'visionBinary'):
            verify_record(data[key])
        for row in data['rows']:
            verify_record(row['rgb'])
            verify_record(row['vision'])
        if data.get('measureHelper') == record(Path(self.config['measureHelper'])):
            self.reference_measurements.setdefault(data['rows'][0]['rgb']['sha256'], record(result))
        siblings = [d['rows'][1] for key, d in self.accepted.items()
                    if next(j for j in self.config['jobs'] if j['key'] == key)['angle'] == job['angle']
                    and job['kind'] == 'grid' and key.startswith('grid-')]
        exact(folder / 'siblings.json', siblings)
        quality = folder / 'quality.json'
        if not quality.exists():
            run([self.config['pythonScientific'], self.config['qualityHelper'],
                '--measurement', result, '--kind', job['kind'], '--siblings', folder/'siblings.json',
                '--output', quality, '--material-node', self.config['materialNode'], '--material-reference',json.dumps(self.config['nativeUpperReference']),
                *(['--reader-aperture',job['readerAperture']] if job.get('readerAperture') else [])], folder, 'quality')
        return data, read(quality)

    def decision_record(self, entry):
        return record(self.root/'attempts'/entry['key']/str(entry['acceptedAttempt']-1)/'decision.json')

    def assign_opening_pair(self, job, entry, data, quality, folder):
        if self.separate_materials:
            return False  # No implicit reassignment through the legacy combined gate.
        # Reuse a measured inversion before another expensive inference. This
        # never widens a gate or rescales an observed contour. Both original
        # decisions survive, plus one explicit joint qualification per candidate.
        if (job['kind'] != 'grid' or job['frame']['expression']['jawOpen'] != .5 or data is None or
                {r['code'] for r in quality['reasons']} != {'speech-phase-order'}):
            return False
        peers = [j for j in self.config['jobs'] if j['kind']=='grid' and j['angle']==job['angle'] and
                 j['frame']['expression']==dict(jawOpen=1, mouthWidth=job['frame']['expression']['mouthWidth'])]
        if len(peers)!=1 or peers[0]['key'] not in self.accepted:
            return False
        peer = peers[0]
        previous = next(f for f in self.summary['frames'] if f['key']==peer['key'])
        if previous.get('roleAssignment'):
            return False
        closed = [self.decision_record(f) for f in self.summary['frames']
                  if f['key'] in self.accepted and next(j for j in self.config['jobs'] if j['key']==f['key'])['kind']=='grid'
                  and f['angle']==job['angle'] and self.accepted[f['key']]['rows'][1]['opening']==0
                  and self.accepted[f['key']]['rows'][1]['width']==job['frame']['expression']['mouthWidth']]
        if job['frame']['expression']['mouthWidth'] != 0 and len(closed)!=1:
            return False
        helper = Path(__file__).with_name('opening_assignment.py')
        request = dict(jobs=[job,peer], sourceDecisions=[record(folder/'decision.json'),self.decision_record(previous)],
                       closedDecisions=closed,materialNode=self.config['materialNode'],nativeUpperReference=self.config['nativeUpperReference'])
        exact(folder/'assignment-input.json',request)
        output = folder/'assignment.json'
        if not output.exists():
            run([self.config['pythonScientific'],helper,'--request',folder/'assignment-input.json','--output',output],
                folder,'assignment',timeout=60)
        result=read(output)
        if result['status']!='accepted':
            return False
        proof=record(output)
        # Publish the two addresses together in the next atomic quality report.
        # No original accepted/rejected attempt is rewritten or recounted.
        original = self.accepted[peer['key']]
        entry.update(status='accepted',acceptedAttempt=len(entry['attempts']),roleAssignment=proof)
        previous['roleAssignment']=proof
        self.accepted[job['key']]={**original,'rows':[result['reference'],result['assignments'][0]['row']]}
        self.accepted[peer['key']]={**data,'rows':[result['reference'],result['assignments'][1]['row']]}
        self.save()
        return True

    def observe(self, job):
        entry = dict(key=job['key'], id=job['frame']['id'], angle=job['angle'], kind=job['kind'], status='running', acquisitions=[], attempts=[], promptExpansions=[], captionRefusals=[])
        self.summary['frames'].append(entry)
        previous_quality = None
        previous_decision = None
        new_slot, seen_requests = 0, set()
        self.cached_request_evidence = {}
        entry['skippedDuplicateRequests'] = []
        for candidate_index, (frame, cached, native, recipe) in enumerate(self.candidates(job)):
            self.verify_sources()
            diagnosis, expansion = None, None
            if cached:
                proof = self.cached_request_evidence.get(self.candidate_key(frame, recipe), {}).get('promptExpansion')
                if proof:
                    from prompt_expansion import reuse
                    expansion = reuse(proof, frame)
                    entry['promptExpansions'].append(expansion)
            if not cached:
                if self.config.get('cachedOnly', False):
                    raise ValueError('Cache-only qualification cannot acquire a photograph or caption')
                if previous_quality is not None:
                    frame, diagnosis = (corrective_pose_request if self.separate_materials else corrective_request)(job, frame, previous_quality, alternative=new_slot)
                elif entry['captionRefusals']:
                    # A rejected caption is not a failed photograph. Keep its
                    # own typed provenance while spending the next normal slot.
                    diagnosis = dict(schema='queen.oral-retry-diagnosis.v1',
                        action='expose-distinct-dental-rows',alternative=new_slot,
                        responsibleStage='prompt-expansion',causeConfidence='explicit-textual-contradiction',
                        materialMeasurement={'stage':'caption-contract'},reasons=['contradictory-oral-caption'],
                        acceptanceThresholdsChanged=False,captionRefusal=entry['captionRefusals'][-1]['evidence'])
                recipe = oral_mask.pose_retry(recipe, job, diagnosis, new_slot)
                if not self.separate_materials:
                    recipe = oral_mask.material_retry(recipe, job, diagnosis, new_slot)
                if self.config.get('promptExpansion'):
                    from prompt_expansion import expand, caption_contract_refusal
                    self.summary['current'] = dict(key=job['key'], slot=new_slot+1, status='preparing-prompt')
                    frame, expansion = expand(self, job, frame, diagnosis)
                    entry['promptExpansions'].append(dict(slot=new_slot+1, **expansion))
                    refusal = caption_contract_refusal(job, frame, self.config['promptExpansion']['instructionPolicy'])
                    if refusal is not None:
                        target = self.root/'prompt-contracts'/job['key']/f'{new_slot+1}.json'
                        target.parent.mkdir(parents=True,exist_ok=True)
                        exact(target, dict(**refusal,slot=new_slot+1,promptExpansion=expansion['evidence']))
                        entry['captionRefusals'].append(dict(slot=new_slot+1,evidence=record(target)))
                        new_slot += 1
                        self.summary['current'] = dict(key=job['key'],slot=new_slot,status='caption-rejected')
                        self.save()
                        continue
                    self.save()
                elif recipe.get('backend') in ('diffusers-flux3-distilled-v1', 'mflux-flux3-distilled-v1'):
                    from retry_prompts import flux3_caption
                    frame = flux3_caption(job, frame, new_slot)
                new_slot += 1
            # Feedback changes the request AFTER the cache inventory's original
            # deduplication. Recheck its actual identity before spending inference.
            key = self.candidate_key(frame, recipe)
            # A remedy can also match a validated cache receipt beyond the
            # configured requalification budget. Do not infer that same photo
            # again or promote its unexamined quality to an acceptance.
            known = self.cached_request_evidence.get(key) if not cached else None
            if key in seen_requests or known is not None:
                if known is not None:
                    for evidence in known.values():
                        verify_record(evidence)
                entry['skippedDuplicateRequests'].append(dict(candidate=candidate_index,
                    requestSha256=hashlib.sha256(key.encode()).hexdigest(), previousDecision=previous_decision,
                    **({'cachedRequestEvidence': known} if known is not None else {}),
                    **({'promptExpansion': expansion['evidence']} if expansion else {})))
                self.save()
                continue
            seen_requests.add(key)
            attempt = len(entry['attempts'])
            folder = self.root / 'attempts' / job['key'] / str(attempt)
            folder.mkdir(parents=True, exist_ok=True)
            if diagnosis is not None:
                exact(folder/'feedback.json', dict(**diagnosis, previousDecision=previous_decision,
                    **({'captionRefusals': entry['captionRefusals']} if entry['captionRefusals'] else {})))
            root_photo = read(native/'receipt.json')['rootPhoto'] if cached else self.config['rootPhoto']
            manifest = dict(schema='queen.face.expression-input.v1', rootPhoto=root_photo, frames=[frame])
            self.expression.validate_manifest(manifest)
            exact(folder/'request.json', manifest)
            native = native if cached else folder/'native'
            self.summary['current'] = dict(key=job['key'], attempt=attempt+1, status='measuring-cache' if cached else 'generating')
            self.save()
            print(json.dumps(self.summary['current']), flush=True)
            if cached:
                generated, new_inference = cached, False
            elif self.config.get('promptExpansion'):
                from prompt_expansion import photograph
                generated, new_inference = photograph(self, frame, manifest, native, recipe)
            else:
                generated, new_inference = self.photograph(frame, manifest, native, recipe)
            if not cached:
                self.new_cache.append(dict(kind=job['kind'], receipt=record(native/'receipt.json'),
                    **({'promptExpansion': expansion['evidence']} if expansion else {})))
            # Commit source evidence before qualification. A measurement error
            # must neither hide the produced photo/cost nor certify its quality.
            acquisition = dict(request=record(folder/'request.json'), receipt=record(native/'receipt.json'),
                               image=record(Path(generated['rgb'])), sourceId=generated['id'], seconds=generated['seconds'])
            if expansion:
                acquisition['promptExpansion'] = expansion['evidence']
            exact(folder/'acquisition.json', acquisition)
            entry['acquisitions'].append(dict(cache=not new_inference,
                origin='generated' if new_inference else 'cache' if cached else 'resumed',
                sourceId=generated['id'], seconds=generated['seconds'],
                evidence={**{k: acquisition[k] for k in ('request', 'receipt', 'image')},
                          'acquisition': record(folder/'acquisition.json'),
                          **({'promptExpansion': expansion['evidence']} if expansion else {})}))
            self.save()
            data, quality = self.measure(job, folder, manifest, native)
            # Commit hashes of all decisions; changing a measurement/quality
            # record between runs cannot silently turn a rejection into success.
            decision = dict(request=record(folder/'request.json'), receipt=record(native/'receipt.json'),
                            image=record(Path(generated['rgb'])),
                            measurement=record(folder/'measurement'/('measurements.json' if data else 'rejection.json')),
                            quality=record(folder/'quality.json') if data else None)
            # Bind the remedy as well as its effective request. The feedback
            # includes the previous decision, so accepted corrections retain
            # an authenticated chain back to the refusal that motivated them.
            if expansion:
                decision['promptExpansion'] = expansion['evidence']
            if diagnosis is not None:
                decision['feedback'] = record(folder/'feedback.json')
            exact(folder/'decision.json', decision)
            row = dict(attempt=attempt+1, cache=not new_inference,
                       origin='generated' if new_inference else 'cache' if cached else 'resumed',
                       sourceId=generated['id'], seconds=generated['seconds'],
                       status=quality['status'], reasons=quality['reasons'], warnings=quality.get('warnings',[]), evidence=decision,
                       metrics=quality.get('metrics', {}), **({'components':quality.get('components')} if self.separate_materials else {}))
            entry['attempts'].append(row)
            accepted = qualified_pose(quality) if self.separate_materials else quality['status'] == 'accepted'
            if accepted:
                if data is None:
                    raise ValueError('Accepted observation has no geometry')
                self.accepted[job['key']] = data
                if self.separate_materials:
                    entry['poseAdmission'] = dict(kind='separate-pose-v1', status='accepted', materialStatus='pending', sourceSha256=quality['sourceSha256'])
                entry['acceptedAttempt'] = attempt+1
                entry['status'] = 'accepted'
                self.save()
                return
            if self.assign_opening_pair(job, entry, data, quality, folder):
                return
            if not retain_measured_support_feedback(previous_quality, quality, cached is not None):
                previous_quality = quality
                previous_decision = record(folder/'decision.json')
            self.save()
        entry['status'] = 'rejected'
        self.summary.update(status='quality-exhausted', current=dict(key=job['key'], status='rejected'))
        self.save()
        raise QualityExhausted(job['key'])

    def run_jobs(self):
        # A local quality refusal cannot discard independent valid acquisitions.
        # Infrastructure/provenance failures still stop immediately.
        rejected = []
        for job in self.config['jobs']:
            self.summary.update(status='running', current=None)
            try:
                self.observe(job)
            except QualityExhausted:
                rejected.append(job['key'])
        self.summary['rejectedRoles'] = rejected
        if rejected:
            self.summary.update(status='quality-exhausted', current=None)
            self.save()
            raise QualityExhausted(', '.join(rejected))
        self.finish()

    def finish(self):
        measurements = []
        for group in self.config['groups']:
            jobs = [job for job in self.config['jobs'] if job['group'] == group]
            data = self.accepted[jobs[0]['key']]
            rows = [data['rows'][0]] + [self.accepted[job['key']]['rows'][1] for job in jobs]
            if any(d['rows'][0]['rgb'] != rows[0]['rgb'] for d in [self.accepted[j['key']] for j in jobs]):
                raise ValueError('Observation references disagree')
            combined = dict(schema='queen.native-mouth-grid.measurements.v1', size=[768,768], rows=rows,
                complete=len(rows)==9, sourceRgbEdited=False, geometryEdited=False,
                visualAccepted=False, productionAccepted=False, requestedCoordinatesAreMeasured=False,
                poseDifferenceSummary=dict(reviewRequiredIds=[r['id'] for r in rows if r.get('headPoseReviewRequired')]),
                observationEvidence=[next(f for f in self.summary['frames'] if f['key']==j['key']).get('roleAssignment') or self.decision_record(next(f for f in self.summary['frames'] if f['key']==j['key'])) for j in jobs])
            file = self.root / (group+'.json')
            exact(file, combined)
            measurements.append(dict(angle=group, file=str(file), sha256=digest(file)))
        exact(self.root/'measured-inputs.json', dict(schema='queen.oral-observations.v2' if self.separate_materials else 'queen.oral-observations.v1', subject=self.config['subject'],
            **({'oralStrategy':self.config['oralStrategy'],'materialStatus':'pending-independent-acquisition', 'photographicEvidence':dict(cacheSupplied=bool(self.config.get('cacheReceipts')),generatedPhotographs=self.summary.get('generatedPhotographs',0))} if self.separate_materials else {}),
            source=self.config['source'], measurements=measurements, acceptedObservations=len(self.accepted),
            uniqueNativePhotographs=len({d['rows'][1]['rgb']['sha256'] for d in self.accepted.values()}),
            qualityPolicy='queen.oral-quality-policy.v1'))
        self.verify_sources()
        self.summary.update(status='complete', current=None)
        self.save()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, required=True)
    args = parser.parse_args()
    def interrupted(signum, frame):
        raise KeyboardInterrupt('Observation worker interrupted')
    signal.signal(signal.SIGTERM, interrupted)
    config = read(args.config)
    root = args.config.parent
    # flock is automatically released after a crash; no stale-lock deletion or
    # guessing about somebody else's process is necessary.
    with (root/'.observation.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        observer = Observer(config, root)
        try:
            observer.verify_mask_sources()
            observer.run_jobs()
        except QualityExhausted:
            return 2
        except BaseException as error:
            observer.summary.update(status='interrupted' if isinstance(error, KeyboardInterrupt) else 'error',
                                    errorType=type(error).__name__)
            if observer.summary.get('current'):
                observer.summary['current']['status'] = observer.summary['status']
            observer.save()
            raise
    return 0


if __name__ == '__main__':
    sys.exit(main())
