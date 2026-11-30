"""Recover source subject regions omitted by segmentation, without editing RGB.

The parser supplies semantic support, not alpha probabilities. Only subject
components attached to the existing opaque person mask can add coverage.
The native mask and source photograph remain available unchanged as evidence.
"""
import importlib.util
import sys
import types

import cv2
import numpy as np


def merge_subject_support(alpha, labels):
    if (alpha.dtype != np.uint8 or alpha.ndim != 2 or
            labels.dtype != np.uint8 or labels.shape != alpha.shape or
            labels.max() > 18):
        raise ValueError('Aligned uint8 alpha and nineteen-class labels required')
    subject = (labels > 0).astype(np.uint8)
    count, components, _, _ = cv2.connectedComponentsWithStats(subject, 8)
    kept = np.zeros_like(subject)
    accepted = 0
    for index in range(1, count):
        region = components == index
        overlap = np.count_nonzero(region & (alpha >= 240))
        if overlap >= max(16, int(region.sum() * .01)):
            kept[region] = 1
            accepted += 1
    # Feather inward in source pixels. Never paint alpha onto parser background,
    # and never erase fine strands already present in the native person mask.
    radius = max(2., min(alpha.shape) / 256.)
    depth = cv2.distanceTransform(kept, cv2.DIST_L2, 5)
    t = np.clip(depth / radius, 0., 1.)
    support = np.uint8(np.rint(t * t * (3. - 2. * t) * 255.))
    refined = np.maximum(alpha, support)
    return refined, {
        'schema': 'queen.source-subject-support.v1',
        'policy': 'semantic-subject-support-v1',
        'foregroundClasses': list(range(1, 19)),
        'acceptedSubjectComponents': accepted,
        'inwardFeatherSourcePixels': radius,
        'changedPixels': int(np.count_nonzero(refined != alpha)),
        'recoveredLowAlphaSubjectPixels': int(np.count_nonzero((alpha < 128) & (refined >= 240))),
        'originalAlphaNeverDecreased': bool(np.all(refined >= alpha)),
        'semanticBackgroundAlphaUnchanged': bool(np.array_equal(refined[labels == 0], alpha[labels == 0])),
        'sourceRgbEdited': False,
    }


def refine_source_subject(rgb, alpha, parser_code, parser_weights):
    import torch
    if rgb.dtype != np.uint8 or rgb.shape != (*alpha.shape, 3):
        raise ValueError('Opaque aligned RGB required')
    package = types.ModuleType('queen_source_subject_parser')
    package.__path__ = [str(parser_code.parent)]
    sys.modules[package.__name__] = package
    spec = importlib.util.spec_from_file_location(package.__name__ + '.bisenet', parser_code)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    torch.set_num_threads(2)
    cv2.setNumThreads(2)
    model = module.BiSeNet(num_class=19)
    model.load_state_dict(torch.load(parser_weights, map_location='cpu', weights_only=True))
    model.eval()
    image = cv2.resize(rgb, (512, 512)).astype(np.float32) / 255.
    image = (image - np.array([.485, .456, .406], np.float32)) / np.array([.229, .224, .225], np.float32)
    with torch.inference_mode():
        labels = model(torch.from_numpy(image.transpose(2, 0, 1).copy())[None])[0].argmax(1)[0].numpy().astype(np.uint8)
    labels = cv2.resize(labels, rgb.shape[1::-1], interpolation=cv2.INTER_NEAREST)
    refined, report = merge_subject_support(alpha, labels)
    return refined, labels, report
