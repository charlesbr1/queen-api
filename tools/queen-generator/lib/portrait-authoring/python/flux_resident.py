"""Route edit and masked edit through one pinned FLUX weight set.

mlx-gen 0.38.0 initializes both variants identically. Inpaint already delegates
its predictor and text encoding to Edit; only its denoising/compositing method
differs. Calling that official method with the resident Edit instance preserves
both algorithms, their caches and weights without a second model allocation.
"""


class ResidentFlux:
    def __init__(self, model_path, *, edit_type=None, inpaint_type=None, model_config=None):
        if edit_type is None or inpaint_type is None:
            from mflux.models.common.config import ModelConfig
            from mflux.models.flux2.variants import Flux2KleinEdit
            from mflux.models.flux2.variants.edit.flux2_klein_inpaint import Flux2KleinInpaint
            edit_type, inpaint_type = Flux2KleinEdit, Flux2KleinInpaint
            model_config = ModelConfig.flux2_klein_4b()
        self.model = edit_type(model_config=model_config, model_path=str(model_path), quantize=None)
        self.inpaint = inpaint_type.generate_image

    def generate_image(self, *, masked, **arguments):
        if masked:
            return self.inpaint(self.model, **arguments)
        return self.model.generate_image(**arguments)
