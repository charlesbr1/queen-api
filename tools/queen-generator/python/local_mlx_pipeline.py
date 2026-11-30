"""Load the pinned, offline MLX face-crop pipeline for one source photo."""

import os
import socket
import sys


def initialize(engine, models, config):
    os.environ.update(FLIP_CHECKPOINT_DIR=str(models), HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")

    def denied(*_args, **_kwargs):
        raise RuntimeError("Network disabled for local generation")

    socket.socket.connect = denied
    socket.create_connection = denied
    sys.path.insert(0, str(engine))
    os.chdir(engine)
    from omegaconf import OmegaConf
    from src.runtime_assets import resolve_runtime_config, missing_runtime_paths
    from src.pipelines.faster_live_portrait_pipeline import FasterLivePortraitPipeline
    from src.utils.mlx_profiles import apply_mlx_profile

    cfg = OmegaConf.load(engine / "configs/mlx_infer.yaml")
    del cfg["animal_models"]
    del cfg["joyvasa_models"]
    del cfg["text_to_speech"]
    resolve_runtime_config(cfg, checkpoint_root=models)
    missing = missing_runtime_paths(cfg)
    if missing:
        raise FileNotFoundError("Missing local weights: " + ", ".join(missing))
    cfg.crop_params.src_scale = config["sourceScale"]
    cfg.crop_params.src_vx_ratio = config["sourceVx"]
    cfg.crop_params.src_vy_ratio = config["sourceVy"]
    cfg.infer_params.flag_pasteback = False
    cfg.infer_params.flag_normalize_lip = False
    cfg.infer_params.flag_stitching = True
    apply_mlx_profile(config["profile"])
    return FasterLivePortraitPipeline(cfg=cfg, is_animal=False)
