"""Explicit local BFL caption expansion with a separately pinned MLX runtime.

This qualification helper does not generate photographs or accept observations.
It uses the official PUP weights and i2i template, with a bounded greedy loop.
The stock streaming driver is deliberately not called: its resource queries
and global limit changes are outside this generator's execution contract.
"""
import argparse
import json
import time
from importlib.metadata import version
from pathlib import Path

from flux3_backend import record, verify
from flux3_prompt import (MODEL, REVISION, SCAFFOLD, MAX_TOKENS, MAX_CAPTION_CHARS,
                         descriptor as source_descriptor, validate_request,
                         reference_bytes, require_input_window)

COMMIT = '6d2f226dde69a32f897ce4722682fb220b261ec6'
VERSIONS = {'mlx-vlm': '0.7.8', 'mlx': '0.32.4', 'mlx-metal': '0.32.4',
            'transformers': '5.14.0', 'huggingface-hub': '1.33.0',
            'pillow': '12.3.0', 'numpy': '2.5.4', 'tokenizers': '0.22.2',
            'safetensors': '0.8.0', 'torch': '2.11.0', 'torchvision': '0.26.0'}
POLICY = 'bfl-i2i-mlx-greedy-language-q4-v1'


def runtime_files(root):
    return sorted(p for p in Path(root).rglob('*') if p.is_file() and
                  p.suffix in {'.py', '.so', '.dylib', '.metallib'})


def descriptor(bound):
    d = json.loads(verify(bound).read_text())
    if (d.get('schema') != 'queen.flux3-mlx-pup-backend.v1' or
        d.get('model') != MODEL or d.get('revision') != REVISION or
        d.get('mlxVlmCommit') != COMMIT or d.get('versions') != VERSIONS):
        raise ValueError('Pinned MLX prompt backend required')
    source = source_descriptor(d['sourceBackend'])
    if d.get('snapshot') != source['snapshot']:
        raise ValueError('Original PUP snapshot required')
    roots = d.get('runtimeRoots', {})
    if set(roots) != {'mlx', 'mlx_vlm'}:
        raise ValueError('Native MLX and caption model sources required')
    if any(not Path(p).is_absolute() or Path(p).is_symlink() for p in roots.values()):
        raise ValueError('Unlinked absolute source roots required')
    files = d.get('runtimeFiles', [])
    paths = {r['path'] for r in files}
    if len(paths) != len(files) or not paths:
        raise ValueError('Unique runtime inventory required')
    if paths != {str(p) for root in roots.values() for p in runtime_files(root)}:
        raise ValueError('Caption runtime source inventory changed')
    for r in files:
        verify(r)
    return d


def finish_caption(tokens, eos, decode):
    if not tokens or tokens[-1] not in eos:
        raise ValueError('Prompt expansion did not finish within its token budget')
    caption = decode(tokens).strip()
    if not caption or len(caption) > MAX_CAPTION_CHARS:
        raise ValueError('Empty or excessive expanded caption')
    return caption


def greedy_tokens(first, advance, eos, maximum=MAX_TOKENS, progress=lambda count: None):
    """Only completed, synchronized steps count; no truncated caption succeeds."""
    if type(maximum) is not int or not 1 <= maximum <= MAX_TOKENS:
        raise ValueError('Bounded caption token budget required')
    if not eos or any(type(t) is not int or t < 0 for t in eos):
        raise ValueError('Explicit EOS token IDs required')
    tokens = []
    for index in range(maximum):
        token = first() if index == 0 else advance(tokens[-1])
        if type(token) is not int or token < 0:
            raise ValueError('Invalid decoded token')
        tokens.append(token)
        progress(len(tokens))
        if token in eos:
            return tokens
    raise ValueError('Prompt expansion did not finish within its token budget')


def quantize_language_sequentially(model, progress=lambda path, count: None, *,
                                   before=lambda path: None, row_chunk_size=4096):
    """Use the same affine quantizer, completing one leaf before the next.

    A single evaluation of the whole lazy conversion graph can exceed Metal's
    command deadline. Materialization order changes, never weights or precision.
    """
    import mlx.core as mx
    import mlx.nn as nn
    from mlx.utils import tree_flatten, tree_unflatten
    if type(row_chunk_size) is not int or not 1 <= row_chunk_size <= 4096:
        raise ValueError('Fixed bounded row chunks required')
    paths = [path for path, module in tree_flatten(model.leaf_modules(), is_leaf=nn.Module.is_module)
             if hasattr(module, 'to_quantized') and hasattr(module, 'weight') and
             module.weight.ndim == 2 and module.weight.shape[-1] % 64 == 0]
    if not paths:
        raise ValueError('No eligible language weights quantized')
    completed = []
    for path in paths:
        module = model
        for part in path.split('.'):
            module = module[int(part)] if isinstance(module, (list, tuple)) else module[part]
        before(path)
        # Resolve the original tensor before a Metal quantization command.
        # load_model creates its lazy source graph in the CPU stream below.
        with mx.stream(mx.cpu):
            mx.eval(module.weight)
        converted = module.to_quantized(group_size=64, bits=4, mode='affine')
        if module.weight.shape[0] > row_chunk_size:
            # Affine groups run along columns, so row boundaries do not split a
            # quantization group or alter its extrema, scale or offset.
            blocks = [[], [], []]
            for start in range(0, module.weight.shape[0], row_chunk_size):
                packed = mx.quantize(module.weight[start:start+row_chunk_size],
                                     group_size=64, bits=4, mode='affine')
                mx.eval(packed)
                for parts, value in zip(blocks, packed):
                    parts.append(value)
            converted.update({name: mx.concatenate(parts, axis=0)
                              for name, parts in zip(('weight', 'scales', 'biases'), blocks)})
        mx.eval(converted.parameters())
        model.update_modules(tree_unflatten([(path, converted)]))
        completed.append(path)
        progress(path, len(completed))
    return completed


def expand(request_file, backend_file, out):
    request_stamp = record(request_file)
    frames = validate_request(json.loads(verify(request_stamp).read_text()))
    bound = record(backend_file)
    d = descriptor(bound)
    for package, expected in VERSIONS.items():
        if version(package) != expected:
            raise ValueError('Caption runtime version changed: ' + package)
    out = Path(out)
    if not out.is_absolute() or any(p.is_symlink() for p in (out, *out.parents)):
        raise ValueError('Unlinked absolute output required')
    out.mkdir(exist_ok=False)
    receipt = dict(schema='queen.flux3-prompt-expansion.v1', status='running',
                   request=request_stamp, backend=bound, helper=record(Path(__file__).resolve()),
                   recipe=dict(policy=POLICY, maxNewTokens=MAX_TOKENS, doSample=False,
                               enableThinking=False, device='mlx-metal', dtype='bfloat16', mode='i2i',
                               loadingPolicy='cpu-source-metal-row4096-quantization-v4',
                               sourceMaterializationDevice='cpu', quantizationDevice='mlx-metal',
                               weightQuantization=dict(bits=4, groupSize=64, mode='affine',
                                                       components=['language_model'], vision='native')),
                   frames=[], photographsGenerated=0, current=dict(phase='load-model'))

    def save():
        temp = out / 'receipt.tmp'
        temp.write_text(json.dumps(receipt, indent=2, allow_nan=False) + '\n')
        temp.replace(out / 'receipt.json')

    save()
    try:
        import mlx.core as mx
        from mlx.utils import tree_flatten
        from PIL import Image
        from transformers import AutoProcessor
        from mlx_vlm.utils import load_model

        root = Path(d['snapshot'])
        with mx.stream(mx.cpu):
            model = load_model(root, lazy=True, strict=True)
        receipt['current'] = dict(phase='quantize-language-weights')
        save()
        def materialized(path, count):
            receipt['current'].update(lastCompletedModule=path, completedQuantizedModules=count)
            if count == 1 or count % 16 == 0:
                save()
                print(json.dumps(dict(event='prompt-weight-progress', **receipt['current'])), flush=True)

        def before_module(path):
            receipt['current']['activeModule'] = path
            save()

        with mx.stream(mx.gpu):
            receipt['quantizedLanguageModules'] = quantize_language_sequentially(
                model.language_model, materialized, before=before_module)
        receipt['current'] = dict(phase='materialize-native-weights')
        save()
        # The visual encoder and ineligible parameters keep their original dtype.
        # Complete each remaining tensor independently instead of another global graph.
        with mx.stream(mx.cpu):
            for _, value in tree_flatten(model.parameters()):
                mx.eval(value)
        processor = AutoProcessor.from_pretrained(root, local_files_only=True, trust_remote_code=False)
        system = json.loads((root / 'system_prompts.json').read_text())['i2i']
        eos = json.loads((root / 'generation_config.json').read_text())['eos_token_id']
        eos = [eos] if isinstance(eos, int) else eos
        for frame in frames:
            receipt['current'] = dict(id=frame['id'], phase='prepare-input')
            save()
            verify(request_stamp)
            images, references = [], []
            for i, ref in enumerate(frame['references']):
                file = out / (frame['id'] + '-ref-' + str(i) + '.jpg')
                file.write_bytes(reference_bytes(verify(ref), len(frame['references'])))
                references.append(dict(source=ref, captionInput=record(file)))
                with Image.open(file) as im:
                    images.append(im.convert('RGB'))
            content = [dict(type='image', image=im) for im in images]
            content.append(dict(type='text', text=SCAFFOLD.format(instruction=frame['prompt'])))
            messages = [dict(role='system', content=system), dict(role='user', content=content)]
            inputs = processor.apply_chat_template(messages, add_generation_prompt=True, tokenize=True,
                                                   return_dict=True, return_tensors='np', enable_thinking=False)
            require_input_window(int(inputs['input_ids'].shape[1]))
            if set(inputs) - {'input_ids', 'attention_mask', 'pixel_values', 'image_grid_thw', 'mm_token_type_ids', 'token_type_ids'}:
                raise ValueError('Unexpected caption input fields')
            if 'attention_mask' in inputs and not (inputs['attention_mask'] == 1).all():
                raise ValueError('Unpadded single caption input required')
            if inputs['input_ids'].shape[0] != 1:
                raise ValueError('One caption at a time required')
            ids, pixels, grid = (mx.array(inputs[k]) for k in ('input_ids', 'pixel_values', 'image_grid_thw'))
            cache = model.language_model.make_cache()
            started = time.perf_counter()
            receipt['current'] = dict(id=frame['id'], phase='first-pass', completedModelPasses=0)
            save()

            def sample(output):
                token = mx.argmax(output.logits[:, -1, :], axis=-1)
                mx.eval(token, [c.state for c in cache])
                return int(token.item())

            def first():
                features = model.get_input_embeddings(ids, pixels, image_grid_thw=grid).to_dict()
                return sample(model.language_model(ids, cache=cache, **{k: v for k, v in features.items() if v is not None}))

            def advance(token):
                return sample(model.language_model(mx.array([[token]]), cache=cache))

            def progress(count):
                receipt['current'].update(phase='decoding', completedModelPasses=count,
                                          elapsedSeconds=time.perf_counter()-started)
                # A deadline can interrupt decoding between any two tokens.
                # Persist every completed pass, without publishing partial text.
                save()
                if count == 1 or count % 32 == 0:
                    print(json.dumps(dict(event='prompt-expansion-progress', **receipt['current'])), flush=True)

            tokens = greedy_tokens(first, advance, eos, progress=progress)
            caption = finish_caption(tokens, eos, lambda t: processor.decode(t, skip_special_tokens=True))
            file = out / (frame['id'] + '.txt')
            file.write_text(caption + '\n')
            receipt['frames'].append(dict(id=frame['id'], instruction=frame['prompt'], references=references,
                                          caption=record(file), seconds=time.perf_counter()-started,
                                          generatedTokens=len(tokens)))
            save()
        receipt.update(status='complete', current=None)
        save()
    except BaseException as error:
        receipt.update(status='error', errorType=type(error).__name__,
                       error=dict(phase=(receipt.get('current') or {}).get('phase'),
                                  type=type(error).__name__, message=str(error)[:2000]))
        save()
        raise
    return out / 'receipt.json'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--request', type=Path, required=True)
    parser.add_argument('--backend', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    print(expand(args.request, args.backend, args.output))
