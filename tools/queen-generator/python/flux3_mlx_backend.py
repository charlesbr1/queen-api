"""Experimental offline FLUX 3 acquisition with pinned native MLX quantization.

This backend requires explicit manifest selection for qualification. It is not
a silent replacement for a deployed FLUX 2 or Diffusers recipe. A generated photograph
still needs the normal measurements and perceptual review before portrait use.
"""
import json
import time
from contextlib import contextmanager
from importlib.metadata import version
from pathlib import Path

from flux3_backend import MODEL, REVISION, SEEDS, Result, record, verify, descriptor as source_descriptor

MFLUX_COMMIT = '498387c6b6b4039dcbe354f6f66ca1b9c52f6209'
VERSIONS = {'mflux': '0.22.0', 'mlx': '0.32.0', 'mlx-metal': '0.32.0',
            'transformers': '5.8.1', 'huggingface-hub': '1.33.0',
            'pillow': '12.3.0', 'safetensors': '0.8.0', 'numpy': '2.5.4',
            'tokenizers': '0.22.2'}
CORE = dict(model=MODEL, revision=REVISION, backend='mflux-flux3-distilled-v1',
            mfluxCommit=MFLUX_COMMIT, steps=16, guidance=None, size=[768, 768],
            scheduler='flux3-distilled-flow-map', canvasPolicy='native-reference',
            dtype='bfloat16', device='mlx-metal', promptUpsampler=False,
            executionPolicy='mflux-native-components-v1',
            attentionPolicy='mflux-native-sdpa-v1', randomGenerator='mlx')


def runtime_files(root):
    """Authenticate executable package code, including Metal kernels, not caches."""
    root = Path(root)
    return sorted(p for p in root.rglob('*') if p.is_file() and
                  (p.suffix in {'.py', '.so', '.dylib', '.metallib'}))


def descriptor(bound, *, verify_files=False):
    d = json.loads(verify(bound).read_text())
    if (d.get('schema') != 'queen.flux3-mlx-backend.v1' or
        d.get('model') != MODEL or d.get('revision') != REVISION or
        d.get('mfluxCommit') != MFLUX_COMMIT or d.get('versions') != VERSIONS):
        raise ValueError('Pinned native MLX FLUX 3 descriptor required')
    source = source_descriptor(d['sourceBackend'])
    if d.get('snapshot') != source['snapshot']:
        raise ValueError('Native MLX must use the authenticated original snapshot')
    if set(d.get('runtimeRoots', {})) != {'mflux', 'mlx'}:
        raise ValueError('Both native MLX runtime roots must be authenticated')
    records = d.get('runtimeFiles', [])
    paths = {r['path'] for r in records}
    if not records or len(paths) != len(records):
        raise ValueError('Unique native MLX source inventory required')
    roots = [Path(r) for r in d['runtimeRoots'].values()]
    if any(not r.is_absolute() or r.is_symlink() for r in roots):
        raise ValueError('Unlinked absolute runtime roots required')
    if any(not any(Path(p).is_relative_to(root) for root in roots) for p in paths):
        raise ValueError('Runtime source escaped its root')
    if verify_files:
        actual = {str(p) for root in roots for p in runtime_files(root)}
        if actual != paths:
            raise ValueError('Installed native MLX source inventory changed')
        for r in records:
            verify(r)
        for r in source['files']:
            verify(dict(path=str(Path(source['snapshot']) / r['file']),
                        sha256=r['sha256'], bytes=r['bytes']))
    return d


def generation_recipe(bound, *, bits=4, seed=86, input_mode='source-native-expression-edit'):
    if type(bits) is not int or bits not in (4, 6, 8):
        raise ValueError('Explicit reviewed 4, 6 or 8 bit MLX quantization required')
    descriptor(bound)
    r = {**CORE, 'size': list(CORE['size']), 'seed': seed, 'inputMode': input_mode,
         'backendManifest': bound, 'weightQuantization': dict(
             policy='mlx-affine-group64-v1', bits=bits, groupSize=64,
             components=['vae', 'transformer', 'text_encoder'],
             eligibleModules='to_quantized', helper=record(Path(__file__).resolve()))}
    validate_recipe(r)
    return r


def validate_recipe(r):
    if any(k not in r or r[k] != v for k, v in CORE.items()) or type(r.get('seed')) is not int or r['seed'] not in SEEDS:
        raise ValueError('Native MLX FLUX 3 recipe changed')
    if r.get('inputMode') not in {'original-photo-only', 'source-native-expression-edit', 'source-native-dual-reference-edit'}:
        raise ValueError('Declared native references required')
    if any(k in r for k in ('diffusersCommit', 'mlxGen', 'maskMethod', 'detailMethod', 'acquisitionMethod')):
        raise ValueError('Incompatible photographic operator')
    q = r.get('weightQuantization', {})
    expected = dict(policy='mlx-affine-group64-v1', groupSize=64,
                    components=['vae', 'transformer', 'text_encoder'], eligibleModules='to_quantized')
    if (set(q) != {*expected, 'bits', 'helper'} or type(q.get('bits')) is not int or
        q['bits'] not in (4, 6, 8) or any(q.get(k) != v for k, v in expected.items())):
        raise ValueError('Native MLX quantization policy changed')
    verify(q['helper'])
    current = record(Path(__file__).resolve())
    if any(q['helper'][k] != current[k] for k in ('sha256', 'bytes')):
        raise ValueError('Native MLX implementation changed')
    descriptor(r['backendManifest'])


def validate_shapes(expected, supplied):
    """Fail before quantization when strict=False would leave random parameters."""
    missing = sorted(set(expected) - set(supplied))
    extra = sorted(set(supplied) - set(expected))
    wrong = sorted(k for k in set(expected) & set(supplied) if expected[k] != supplied[k])
    if missing or extra or wrong:
        raise ValueError('FLUX 3 mapped parameter mismatch: ' + json.dumps(
            dict(missing=missing, extra=extra, wrongShape=wrong)))


def validate_component_shapes(name, expected, supplied, rotary=None):
    # This sole parameter is a deterministic RoPE table, constructed from the
    # pinned Qwen config, not learned or persisted in the official checkpoint.
    expected = dict(expected)
    if name == 'text_encoder':
        if (rotary != dict(dim=128, base=5000000.0, scaling_factor=1.0) or
            expected.get('rotary_emb.inv_freq') != (64,) or 'rotary_emb.inv_freq' in supplied):
            raise ValueError('Unexpected derived rotary table')
        expected.pop('rotary_emb.inv_freq')
    validate_shapes(expected, supplied)


@contextmanager
def strict_weight_loading():
    # Keep native mapping, quantization and math. Only assert completeness before
    # the upstream loader's permissive update; restore even if loading raises.
    from mlx.utils import tree_flatten
    from mflux.models.common.weights.loading.weight_applier import WeightApplier
    original = WeightApplier._set_weights

    def checked(weights, models, components=None):
        for name, model in models.items():
            supplied = weights.components.get(name)
            if supplied is None:
                raise ValueError('Missing component: ' + name)
            shapes = lambda tree: {k: tuple(v.shape) for k, v in tree_flatten(tree)}
            rotary = None
            if name == 'text_encoder':
                from mflux.models.flux2.model.flux2_text_encoder.qwen3_text_rotary_embedding import Qwen3TextRotaryEmbedding
                if type(model.rotary_emb) is not Qwen3TextRotaryEmbedding:
                    raise ValueError('Unexpected rotary implementation')
                rotary = {k: getattr(model.rotary_emb, k) for k in ('dim', 'base', 'scaling_factor')}
            validate_component_shapes(name, shapes(model.parameters()), shapes(supplied), rotary)
        return original(weights, models, components)

    WeightApplier._set_weights = staticmethod(checked)
    try:
        yield
    finally:
        WeightApplier._set_weights = staticmethod(original)


def event(name, **fields):
    print(json.dumps(dict(event=name, **fields)), flush=True)


class Progress:
    def __init__(self):
        self.started = time.perf_counter()

    def call_in_loop(self, *, t, **kwargs):
        # mflux evaluates latents just AFTER this callback. Do not call this a
        # synchronized step or sample tensors merely to report progress.
        event('flux3-mlx-step-submitted', step=t + 1, expected=16,
              gpuSynchronized=False, elapsedSeconds=time.perf_counter() - self.started)


class ResidentFlux3MLX:
    def __init__(self, bound, *, bits=4):
        self.recipe = generation_recipe(bound, bits=bits)
        d = descriptor(bound, verify_files=True)
        for package, expected in VERSIONS.items():
            if version(package) != expected:
                raise ValueError('Native MLX runtime version differs: ' + package)
        import mflux
        import mlx.core as mx
        from mflux.models.common.config import ModelConfig
        from mflux.models.flux3.variants import Flux3KleinEdit
        if str(Path(mflux.__file__).parent) != d['runtimeRoots']['mflux'] or not Path(mx.__file__).is_relative_to(d['runtimeRoots']['mlx']):
            raise ValueError('Authenticated MLX code is not the imported code')
        event('flux3-mlx-load', status='running', bits=bits)
        started = time.perf_counter()
        with strict_weight_loading():
            self.model = Flux3KleinEdit(model_config=ModelConfig.flux3_image_klein(),
                                       model_path=d['snapshot'], quantize=bits)
        if self.model.bits != bits or self.model.compute_precision.dtype is not None or self.model._noise_override is not None:
            raise ValueError('Unreviewed MLX precision or sampling override')
        if any((self.model.callbacks.in_loop, self.model.callbacks.before_loop,
                self.model.callbacks.after_loop, self.model.callbacks.interrupt)):
            raise ValueError('Unexpected native callbacks')
        self.quantized_modules = {name: [path for path, layer in getattr(self.model, name).named_modules()
            if hasattr(layer, 'bits') and layer.bits == bits] for name in ('vae', 'transformer', 'text_encoder')}
        event('flux3-mlx-load', status='complete', seconds=time.perf_counter() - started,
              quantizedModules={k: len(v) for k, v in self.quantized_modules.items()})

    def generate_image(self, *, seed, prompt, image_paths, masked=False, num_inference_steps=16,
                       width=768, height=768, guidance=None, scheduler='flux3-distilled-flow-map',
                       canvas_policy='native-reference'):
        from PIL import Image
        if (masked or type(seed) is not int or seed not in SEEDS or
            (num_inference_steps, width, height, guidance, scheduler, canvas_policy) !=
                (16, 768, 768, None, CORE['scheduler'], CORE['canvasPolicy'])):
            raise ValueError('Unreviewed native MLX sampling parameters')
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 4096:
            raise ValueError('Bounded exact caption required')
        if not image_paths or not 1 <= len(image_paths) <= 2:
            raise ValueError('One or two native references required')
        for path in image_paths:
            with Image.open(path) as image:
                if image.mode != 'RGB' or image.size not in ((768, 768), (1024, 1024)) or image.getexif().get(274, 1) != 1:
                    raise ValueError('Unrotated native RGB reference required')
        hf = self.model.tokenizers['qwen3_vl'].tokenizer
        text = hf.apply_chat_template([{'role': 'user', 'content': prompt}], tokenize=False, add_generation_prompt=True)
        if len(hf(text, truncation=False)['input_ids']) > 4096:
            raise ValueError('Caption would be silently truncated')
        progress = Progress()
        self.model.callbacks.register(progress)
        try:
            generated = self.model.generate_image(seed=seed, prompt=prompt, image_paths=image_paths,
                         num_inference_steps=16, width=768, height=768, guidance=None)
        finally:
            self.model.callbacks.in_loop.remove(progress)
        return Result(generated.image)
