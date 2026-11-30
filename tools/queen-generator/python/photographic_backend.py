"""Explicit photographic backend selection; legacy receipts remain unchanged."""
import os
from importlib.metadata import version
import flux3_backend

def selected_recipe(legacy):
 if not os.environ.get('QUEEN_FLUX3_BACKEND'):
  if 'QUEEN_FLUX3_WEIGHT_POLICY' in os.environ or 'QUEEN_FLUX3_MLX_BITS' in os.environ:raise ValueError('FLUX 3 weight policy requires its explicit backend')
  return legacy
 if 'QUEEN_FLUX3_MLX_BITS' in os.environ:
  from flux3_mlx_backend import generation_recipe
  bits=os.environ['QUEEN_FLUX3_MLX_BITS']
  if bits not in ('4','6','8') or os.environ.get('QUEEN_FLUX3_WEIGHT_POLICY')!='mlx-affine-group64-v1':
   raise ValueError('Explicit native MLX precision and policy required')
  return {**generation_recipe(flux3_backend.record(os.environ['QUEEN_FLUX3_BACKEND']),bits=int(bits),input_mode=legacy['inputMode']),
          **{k:legacy[k] for k in ('helperSha256','fixedHelperSha256')}}
 return {**flux3_backend.generation_recipe(input_mode=legacy['inputMode']),
         **{k:legacy[k] for k in ('helperSha256','fixedHelperSha256')}}

def matches(recipe,expected):
 if recipe.get('model')==flux3_backend.MODEL:
  flux3_backend.validate_recipe(recipe)
  # Historical input-lineage validators describe their old FLUX 2 shape.
  # A genuine pinned FLUX 3 source is still valid; its precision stays in
  # its own receipt. Same-backend recipe comparisons keep precision exact.
  same_weights=(expected.get('model')!=flux3_backend.MODEL or recipe.get('weightQuantization')==expected.get('weightQuantization'))
  return recipe['inputMode']==expected.get('inputMode',recipe['inputMode']) and recipe['seed']==86 and same_weights
 return all(recipe.get(k)==v for k,v in expected.items())

def validate_runtime(recipe):
 if recipe.get('backend')=='mflux-flux3-distilled-v1':
  import flux3_mlx_backend as mlx
  mlx.validate_recipe(recipe);mlx.descriptor(recipe['backendManifest'],verify_files=True)
  for package,expected in mlx.VERSIONS.items():
   if version(package)!=expected:raise ValueError('Native MLX runtime version differs: '+package)
  return
 if recipe.get('model')==flux3_backend.MODEL:
  flux3_backend.validate_recipe(recipe)
  d=flux3_backend.descriptor(recipe['backendManifest'],verify_files=True)
  for package,expected in flux3_backend.runtime_versions(d['versions']).items():
   if version(package)!=expected:raise ValueError('FLUX 3 runtime version differs: '+package)
 else:
  import generate_flux_views as fixed
  if version('mlx-gen')!=fixed.MODEL_PACKAGE_VERSION:raise RuntimeError('Pinned mlx-gen required')
  fixed.cached_model_snapshot()

def load_model(recipe):
 if recipe.get('backend')=='mflux-flux3-distilled-v1':
  from flux3_mlx_backend import ResidentFlux3MLX
  return ResidentFlux3MLX(recipe['backendManifest'],bits=recipe['weightQuantization']['bits'])
 if recipe.get('model')==flux3_backend.MODEL:return flux3_backend.ResidentFlux3(recipe['backendManifest'],weights=recipe.get('weightQuantization',{}).get('policy','bfloat16'))
 validate_runtime(recipe)
 import generate_flux_views as fixed
 from mflux.models.common.config import ModelConfig
 from mflux.models.flux2.variants import Flux2KleinEdit
 return Flux2KleinEdit(model_config=ModelConfig.flux2_klein_4b(),model_path=str(fixed.cached_model_snapshot()),quantize=None)

def parameters(recipe):
 return dict(num_inference_steps=recipe['steps'],width=768,height=768,guidance=recipe['guidance'],
             scheduler=recipe['scheduler'],canvas_policy=recipe['canvasPolicy'])
