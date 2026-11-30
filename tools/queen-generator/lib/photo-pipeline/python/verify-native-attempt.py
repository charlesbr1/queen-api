"""Verify completed native request keys without importing model code or weights."""
import argparse
import hashlib
import json
from pathlib import Path


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def read_record(record):
    file = Path(record['path'])
    if file.is_symlink() or not file.is_file() or sha(file) != record['sha256']:
        raise ValueError('Native key input changed or linked')
    return json.loads(file.read_text())


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def verify(value):
    if value.get('schema') != 'queen.native-attempt-key-input.v1' or not isinstance(value.get('rows'), list) or not 1 <= len(value['rows']) <= 2:
        raise ValueError('One candidate and at most one raw parent required')
    result = []
    for entry in value['rows']:
        manifest, receipt = read_record(entry['manifest']), read_record(entry['receipt'])
        if receipt.get('status') != 'complete' or not receipt.get('finishedUtc') or receipt.get('manifestSha256') != entry['manifest']['sha256']:
            raise ValueError('Incomplete or mismatched native receipt')
        if entry['kind'] == 'raw':
            requests = [r for r in manifest['frames'] if r['pointId'] == entry['pointId']]
            frames = [r for r in receipt['frames'] if r['pointId'] == entry['pointId']]
            if len(requests) != 1 or len(frames) != 1:
                raise ValueError('Unique raw request required')
            key = fingerprint(dict(recipe=receipt['recipe'], sourceSha256=manifest['source']['sha256'], request=requests[0]))
        elif entry['kind'] == 'neutral-correction':
            requests = [r for r in manifest['frames'] if r['id'] == entry['id']]
            frames = [r for r in receipt['frames'] if r['id'] == entry['id']]
            if len(requests) != 1 or len(frames) != 1:
                raise ValueError('Unique neutral request required')
            key = fingerprint(dict(recipe=receipt['recipe'], rootPhoto=manifest['rootPhoto'], request=requests[0]))
        else:
            raise ValueError('Unsupported native attempt kind')
        if frames[0].get('requestKey') != key or entry.get('requestKey') != key:
            raise ValueError('Exact historical native request key differs')
        result.append(dict(kind=entry['kind'], manifestSha256=entry['manifest']['sha256'], receiptSha256=entry['receipt']['sha256'], requestKey=key))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.input.is_symlink() or args.output.is_symlink():
        raise ValueError('Linked native key evidence is forbidden')
    data = args.input.read_bytes()
    rows = verify(json.loads(data))
    report = dict(schema='queen.native-attempt-key-proof.v1', inputSha256=hashlib.sha256(data).hexdigest(), verifierSha256=sha(__file__), rows=rows)
    with args.output.open('x') as target:
        target.write(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    main()
