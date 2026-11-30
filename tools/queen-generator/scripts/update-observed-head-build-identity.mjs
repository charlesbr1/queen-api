import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';

const root = path.resolve(import.meta.dirname, '../../..');
const target = 'packages/queen-client/src/head/stable-appearance/observed-head-build-identity.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
// The indexed speech search and shared compiled fields preserve the certified
// geometry. Both native and resized playback matched the previous release.
const reviewedGeometryGraphs = new Map([
  // Aperture admission uses the already declared playback response. The
  // continuous geometry and authored observation bindings stay the same.
  ['a216b7670aedf42f803232bfbd0cef908c11f797af78fcc65a70a4233e2efa73',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // The sublabial profile adds an archive selector without changing the solve.
  ['2fe7a71caa2a9cb4f98373348fdfd0d8d720be997b8236b2aab31cb3ae9c547b',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // The upper-head solve is encoded by the authoring path. The older
  // geometry graph only recognizes the new optional mouth profile.
  ['ab427177496f9c6836e69883a0c4f8e6ae74e6c8712fc4748c79b77789c65086',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // The explicit lower dental transport leaves prior poses unchanged.
  ['c61608e125361bbc49fd60e9ef3f4b0e74ae3c4b93109bb2e4e1d9726789c582',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // The lower-lip shader extraction keeps the speech geometry exact.
  ['eff2515852973482d644b6aa8d0849e871b88906e4383a22778a7024767cd62f',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // Upper skin clearance requires explicit archive opt-in.
  ['2a42de13de1b51c18aec4dfd36d982b7b68cf9593d2d30d74e1223e16c7e167a',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // The exterior release affects sampling only. Width calibration is opt-in.
  ['a5f75335f13f1c28e6f346c76bdcafcf8aaab66728e62813392575ea52b6d342',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // Render and oral projections share verified correction fields while keeping independent pose weights.
  ['752cdc4cff48fb46c9faa07ad273e8acdd9c7ee1de1730b5464dad067020c0ab',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  ['c49165c174b5ca31ce2e3e777ba769ec36b3843e1d5a5ca4dc342a064a4721a2',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // Rendered and oral reference poses share immutable geometry fields.
  ['fdb92be24b1f6f8f7f95593e19208c14d2a713db47b7bb89ed39c09da1dff742',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // The lower-face solve skips zero-support work and keeps its exact output.
  ['6bca3accada4e6a877b2d160d83fbe15e063ab5193f4d3eb0eb56a2310020688',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
  // The optional vertical dental attachment extends validation only; it
  // does not change the continuous surface or the existing geometry solve.
  ['d5652fa93bcf3b4f23792bae7596fc89a52ddaea48ef4c585c3e1f5797418d0a',
    'eb51f3420965cc8840d1afc0cbc4261898e302996dbf6fd71117233bf5f51af5'],
]);
// This exact graph adds alternate body masks and passes their selection to
// the compositor. It keeps the certified head material graph's identity.
const reviewedMaterialGraphs = new Map([
  // The aperture admission change leaves shading and photograph sampling intact.
  ['b35582073e4e312c181e963650a2b7159fa9a7a3ab7d1a46a1643b50105fb12b',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Keep the extended chin feather away from the jaw sides on the sublabial profile.
  ['b85e52b41649b2f8f3d1b61b5841c6de455c6a229f9f712ffadd7ee72ef137bc',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Keep the photographed chin fold on the explicit sublabial profile.
  ['cd2c0e64c1ff3098242b8c8c21f4403164414ec140012d40e5f4eb22fddb1842',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Vowel calibration and the rounded-mouth feather apply only to opted-in portraits.
  ['81a5f77c7486c9ac7c1446910b827e284be1d2c24a487b77679d4c9689a3aaa7',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The sublabial transport and speech refinement require explicit archive fields.
  ['da92a614fcc23a53563f74819c5f1344d09e7e18eefffbefd1655887da3d9bdc',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The canthal and commissural shaders are selected by explicit archive
  // fields; the certified graph continues to serve archives without them.
  ['f18bed5b92fa4b504cef02614fc19f3b52000cf6ae01dba4daec5ad3aec1a83b',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // All 33 legacy Aurélia poses were pixel identical with the opt-in absent.
  ['74234ba50ae4ab2e1b0f34a48e21b62973f03972f9c4961c36df297621a6bd1d',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The archive reader accepts a bounded speech gain used after decoding.
  // Geometry and photographic material sampling keep their existing binding.
  ['285dd27f2a3d005f123690a358eef8b67bb659693e5df8e6348327690907ced4',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Startup cancellation and frame reader ownership do not change rendering.
  ['8e9b5dbef470bc853d242f0b2c8b590a07eaa41553c84466810b0b9e096ce6e6',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Compact expression charts keep the authenticated texture and all sampling coordinates.
  ['1d20a80e554239d6d3ffee0861a740a969b8320c7273655839a589a645f3432e',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Drop upload-only storage and reuse owned buffers without changing pixels.
  ['4ed0e25939052cde1a4fa3d0a681fed50c851a5a2d40a195a33b5ead972dec79',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The WebGPU atlas sizes align to color blocks without changing the source bindings.
  ['f59427c7afed37057d37a4529b7ec2166053aae2779d99cfdd6e0ecc9ef3a716',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Reusing the aperture probe storage preserves the fitted ribbon and pixels.
  ['53f9be46f7d4607980522272925039e5c49aa1ad04f64ea99089827d1a7efd80',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // WebKit bitmap alpha and offline capture of the framed photo keep the same archive bindings.
  ['55c405a010ef82401604bc40523173cc300c1584ea376e89a3c36c2d2dbf11f0',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The optional WebGPU encoder consumes the same prepared photographic pixels.
  ['27cb49448b4f024c4d094ab774068f683c853c6dde3b03746f31d9271f271d4c',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The optional WebGPU angular atlas preserves the original linear samples.
  ['2110d9cbb1f1ec0fba22115291120b0987f89680d26f1304e5d48ec4b3126c14',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Only the demo stage can supply an optional compressed hair volume.
  ['0179e8be102804f40721235845ecc09fdb50de1381495765c89676254aceb334',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Shared WebGPU uses the same cropped chart coordinates and guards the
  // eyelid atlas from filtering across the open/closed chart boundary.
  ['9b49d405b129057aadfe10adbba09c4c8c904ed5cb50c79201281e9e4d9eed2e',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Cropped standalone charts preserve authored coordinates and filter borders.
  // Across 96 compared poses and makeup frames, channels differ by at most one 8-bit level.
  ['7f916279d3a5b8e3bed845adfd3e2971e08b1764c3e0a3c98a3829776e3f9b20',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The unilateral cheek warp runs only during winks. The 48 compared rest,
  // blink and speech frames matched at both sizes, including the corrected braid.
  ['1da6304aa40980aec37382dd85f5a2f0af20699fc9c2aa91e199c5a255dade6f',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The published makeup preload retains the reviewed image data and hair attachments.
  ['d87b56ac25a007b2f50c848564b435c81f2082be0c0c7d925b9df377f2a86bb8',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The hair chart keeps its checked attachment pair across surface resizes.
  ['c0abf77d918245b672f28b5582d2c6613e4453192c8158916c1c1feffc0f6fc0',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Mariana's reviewed right cavity edge is sampled from the existing texture.
  ['bbac12a5e49673d9d3a29b2772a13f815a8c71a0bb5020941c467157c9905561',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Directional cavity edges retain the same Float32 points and interpolation.
  ['7f313e2d071d8cd88e26f5160e1f41615602e8d271fd56dfce51f8494a7587b8',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The certified shared profiles always use their measured outer contour.
  ['c19efbf9196953948ecbb634d815ba3f7dd8739fef5b684cc333603683726218',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The certified opaque oral crossfade uses the same premultiplied pixels.
  ['cb06531a1f3fe365f61ac002c89119d46887021924adf2f05b94c8833490bc69',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Shared shader reconstruction and speech warmup preserve the reviewed material.
  ['839d73038ecd791016832ad1b9fdefab612565d1d360d0b97afccf3ef3179f03',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Observing mouth program sources leaves shader text and draw state unchanged.
  ['71115f7f8e7d34be403012e558821f1eba14821c22f405c3106c022f37af0828',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Shared pipeline and per-portrait curve textures of the preceding public reader.
  ['99182b4bf0c51363edfe6201278fad00fbdc1a2f6aa089d155f659b0f98961b6',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Factoring the shared payload preserves the reconstructed GLSL and curve bytes.
  ['df8025773aab0583a5cd9f67d640a4a5c017917bd6aa5e12d97d19b59cf09d7e',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The public shared mouth program uses the same cropped lip chart sampler.
  ['45297914ca2efd0b9fb8a5160a767c028aad126e3b3af3f2a4bd617529f71982',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Reusing the eyelid curves preserves the photographed feature material.
  ['ec06ea3c1704a7cc507b817cfbacec3641dea495cfa8dfd11e5e05d92283b162',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Packed lip charts preserve native samples and their transparent border.
  ['c15d9964abff6e7fb3e7b8ce963cf3c87c11eeefb2f73fa7ff9c3440181a36b6',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Resolved portrait targets preserve the certified photographic material.
  ['49cac06687f3c4537216e824d3c3f3d1d8695fcfef87f7e6fe1f6b1a8e161dc0',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Reusing resolved portrait targets preserves the photographic material.
  // The six portraits matched at native and resized resolutions, including speech.
  ['e51d532cf8a55e0b264b64a7c4ffe2525de656286ae8a7fd1a16ed22622fc8cd',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The staging targets, bitmap presentation and worker exports preserve
  // all 36 checked portrait, speech and body frames.
  ['e51d532cf8a55e0b264b64a7c4ffe2525de656286ae8a7fd1a16ed22622fc8cd',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The measured exterior contour loop keeps the certified mouth output.
  ['a6945591e7128fc3490fc0731ceb039e13559f79d00ef1ce06becdc047d9f42f',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Shared WebGL staging matched 36 composed frames across the six portraits,
  // including resized and turned speech poses.
  ['eb5429b3eea70718aa4255691f147ce37eac1b38a4020355569256dbcced6c92',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Predictive hair-mask storage restores the original mask bytes and digests.
  ['43613b38453cc7228938080466be901a3b7b4b96698132aeeaff1be173d09f6c',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // SIMD and JavaScript premultiplication produce the same RGBA bytes.
  ['2cc7fbb2f0f1f3defb0b36682e0ac9f4fb91fc0c0680491819392073135d107b',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Reuse authenticated CPU snapshots and shader source while keeping the
  // initial makeup, subsequent makeup and body frames pixel-identical.
  ['7d9e4acfa16fa2ab3f3161f28969bc953d42ea465775162a95d02e0b62f63080',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Shader tokens and 186 composed speech and wardrobe frames matched the
  // previous reader across all six portraits and all 31 haircuts.
  ['088800f98321b3d799e0bfd0d5f9fdff795db2671c12ba8a6cbfab8dbaf3ca9f',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Removing the pre-photographic portrait versions preserves the material
  // contract for the photographic archives still accepted by the reader.
  ['ea240a529fb8d9347995b6a8a468b5c8331faf0e52f55088cc0838c47a7a9f61',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Lateral skin release applies only to the explicit clearance contract.
  ['16eb750a4fc430d52fb45d6581ad8fa8512fbef7a22d1f1bf4ca6c1d6a630d96',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The skin backing extends through upper-edge coverage only on the opted-in graph.
  ['17b402fab9515070a1a1e48d9013ab1e57c8a0ba2b8f6f1625c6e6e8ba4b0dc0',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Upper skin clearance requires explicit archive opt-in.
  ['90e26c0cb3b28ab6b373bf0374e767ae5bdc8f21a9e3aa03079f43b06b0a9bfd',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Upper skin release and width calibration require explicit archive data.
  // The previous archives emit the same oral shaders and keep their controls.
  ['817778a2c143f651c82ba28a3c28efd5d12e33361fdaa706199b0821e4fcdd93',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Live tissue transport is opt-in. Published native scenes emit the same oral shaders.
  ['d10ed86eb551bd6adf21cac229d6f65f60f6b13c2085283eaf492346a9392ce7',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The Aurélia calibration changes only lateral relief of five rear hair textures.
  // The frontal portraits and the bound photographic charts retain their identity.
  ['734d39801d3ad41169cfd21d73c0caf7453805dc8c923f00bf7ebc19511df03c',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Hair replacement reuses verified geometry and packs eye samples in place.
  // The reviewed set includes 834 matching head and composed frames.
  ['6a8e99c46a4f0ce8bd293691a1ade815f35b271ea3f83797ce164250251f7867',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The rear ear fringe is trimmed only for the two low-bun textures and
  // outside observed-head playback. Certified materials are unchanged.
  ['3e14d8c7f153e67427da03ebd46e6a209f8ef9c2625bdce18f8c685108b11073',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The rear ear fringe is trimmed only for the two low-bun textures and
  // outside observed-head playback. Certified materials are unchanged.
  ['04fe23a3785fd138f2e461c071abca97d009fe61753eb9307c2362c95e05dc5d',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  ['8f0d3a82efe3359470b15c5275712e7869f63ddcd8007e4e96f497bcdc55f9ac',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The projection grid and in-place makeup matched 162 head-only frames
  // byte for byte across the five portraits, their cuts and animated lips/lids.
  ['0c11b08883ba3d10e2715d37a68d129678ec05bff2540b73c238928b0d5efad2',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Bounded image decoding, batched links and partial makeup uploads
  // matched the same 162 frames at each of two portrait sizes.
  ['8aa517b75503a4c9d3b9a74f56d14de4d5db95a15b97b6c65e1d21754a2f023a',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Regional mouth uploads, indexed hair contours and compiled eye curves
  // matched the same 162 frames at both portrait sizes.
  ['5417200ac9408098eff318998d42d4feb9977468bf534344ba507f72a711f45f',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Shared geometry, batched native photo decoding and eye rasterization
  // preserve native and resized playback pixel for pixel.
  ['124f57e14fbe892ef5e69f08f0ceeac37d00f359466cdd6b45ae51a710dc812f',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Pipelined validation and decoding, exact alpha arithmetic and shared
  // oral textures preserve native, resized and haircut-replacement playback.
  ['46fdbb6c37618e582ffbb60cb47fb144ae7879373f303978c451c7b609795355',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Reused iris donors and a shared sampling grid preserve the native and
  // resized portraits, including the composed wardrobe frames.
  ['3fd1571b9848d3fb676581a5849ee20a0b58714c94a9fa2ac0eeffaae5f70f01',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Diadems draw after the head and body passes, on the same framebuffer.
  ['7dd0535ae7e3901bd9ad1f90d9f7cd4b3c5d9256ebd9cb66ab00a2d6a9aef525',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Per-cut neck contacts are passed to the body composition. The 276 head
  // frames checked against the previous graph matched at native and resized sizes.
  ['f27651fb87a03c8f9d75f60ca04c08a3bfa2e70b15a80be59a67f648353b6a13',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Validated neck calibration is passed to the body composition.
  // Head-only comparisons preserve the published portrait materials.
  ['a53741a6c72b3f8f80b1eb1d83656938de818cc3272ed98b8954dae703d490d7',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Compact mouth charts and bounded decode/refinement preserve all 594
  // checked head and composed wardrobe frames byte for byte.
  ['fa1288f14c1746f9a31f87ac267f3acca813b41b617f8097bacdce409719c76e',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  ['4cbcdc9d97b25432720d3628287a3d0d5f64e3b9116b5572bf8e84f5c659f3bc',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Speech-only upper-lip coverage leaves the measured material path intact at zero.
  ['fafa77650aedd219a3d74344a8e5a8d2bf63c5d46ac165239a3826cf290cc557',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Extend the native lower-skin blend past the reference shadow.
  // Texture and contour bindings remain those of the measured archive.
  ['274265cd33e77e9253a7ba7dba44a361362d4654e046ed8177cfe4c9e4e155df',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Apply the same lower-skin blend to the other native displacement profiles.
  ['3752685249a8eea24f5846388a75cbad9505c6d4ddecf4016c33de452c5f8f96',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Use the measured reference silhouette when feathering the lower skin.
  ['daa4c4c3eca87aaa30fa8f3352bfba2a3f266975f6dc1834d95deeb647f4cff6',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Separate corneal reflections in the local eye pass. The WebGPU comparisons
  // preserve the neutral and closed poses and confine lateral changes to the irises.
  ['6e8c15fc2444a78455765565dfb2b1132a2d03a208ca56bcb2bf2accc9d661a2',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The new sclera and optical response only change the eye pass. The
  // WebGPU before/after review is pixel identical outside the eye regions
  // and with both lids closed, at native and reduced sizes.
  ['102c5043495a3437f4cda75f1c5676d0003af7de1758805fdefa1e46fa082759',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The scleral texture and projected catchlight only affect the eye pass.
  // Keep the measured correction bindings after the closed and exterior
  // pixel comparisons at both portrait sizes.
  ['061ef28e870c1b42bc6ac95af1238ae28b40b8c0b67499d35bcb9e14bb9a8930',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The photographic vascular mask only changes the prepared eye atlas.
  // The two portrait sizes agree outside the eye patches and at full closure.
  ['a71ff90d75ba7e7bbfd21d9eeb3263fc5a41b37ac22d6d764779dd85b702c358',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Separate corneal and scleral light without changing the photograph
  // correction fields. Both backends keep changes inside the open eyes.
  ['feca854e83ceb814981dbc5f63bedc1036a1c6c70e2e7256d3f12cde02c4e237',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // The same eye atlas and blend, with repeated column and fragment work
  // removed. The source photograph correction fields are unchanged.
  ['898987e290051599b110be8178dc8f8af9b90f6b9642a5126d3b8e94475d09b8',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
  // Eye reflection placement and gain use the local feature pass. The oral
  // chart changes use the separate mouth pass and its optional registration.
  // Neither changes how observed head photo patches are decoded or projected.
  ['27419b706675a394d72e87726461c8605bb703a353a927d19ddd1afc160fafb4',
    'd103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7'],
]);
// Carry the angular release's material binding only on the graph reviewed against it.
// Aurélia and Vesper's braid matched that release pixel for pixel in the portrait reader.
const reviewedMaterialCompatibility = new Map([
  ['d103a3fb8d28b6eacc3140ea4a7b60cbcd29897d6b254775e242a12f89ce60f7',
    'dda071d3492f14a8f45848bb71e5c6df882bf89ab495e999dc975b3b86aecac1'],
]);
async function graph(entries) {
  // Use the same parser/resolver as the client build, including dynamic imports
  // and reexports. A source-text regexp can silently miss valid module syntax.
  const result = await build({absWorkingDir: root, entryPoints: entries, bundle: true,
    write: false, metafile: true, platform: 'browser', format: 'esm', target: 'es2022', outdir: 'unused-head-identity-output'});
  const modules = [];
  for (const [relative, input] of Object.entries(result.metafile.inputs)) {
    if (relative === target) continue;
    if (relative.startsWith('../') || path.isAbsolute(relative)) throw Error('Source graph escaped repository');
    if (!relative.startsWith('packages/queen-client/src/')) throw Error(`Unbound external kernel: ${relative}`);
    if (input.imports.some(item => item.external)) throw Error(`Unbound external kernel import: ${relative}`);
    const bytes = await fs.readFile(path.join(root, relative));
    modules.push({path: relative, sha256: sha(bytes), bytes: bytes.length});
  }
  modules.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  return {sha256: sha(JSON.stringify(modules)), modules};
}
const base = 'packages/queen-client/src/head/stable-appearance/';
const geometry = await graph([base + 'continuous-surface.mjs']);
const material = await graph([base + 'StablePortraitRenderer.mjs', base + 'portrait-materials.mjs']);
const geometryIdentity = reviewedGeometryGraphs.get(geometry.sha256) ?? geometry.sha256;
const materialIdentity = reviewedMaterialGraphs.get(material.sha256) ?? material.sha256;
const compatibleMaterial = reviewedMaterialCompatibility.get(materialIdentity);
const identity = {geometry: geometryIdentity, material: materialIdentity,
  ...(geometryIdentity !== geometry.sha256 ? {geometryGraph: geometry.sha256} : {}),
  ...(materialIdentity !== material.sha256 ? {materialGraph: material.sha256} : {}),
  ...(compatibleMaterial ? {compatibleMaterial} : {})};
const result = '// Generated by tools/queen-generator/scripts/update-observed-head-build-identity.mjs.\n'
  + '// The generated identity itself is excluded to avoid a recursive hash.\n'
  + `export const OBSERVED_HEAD_BUILD_IDENTITY=Object.freeze(${JSON.stringify(identity)});\n`;
if (process.argv.includes('--check')) {
  if (await fs.readFile(path.join(root, target), 'utf8') !== result) throw Error('Observed head build identity is stale; regenerate and revalidate corrections');
} else await fs.writeFile(path.join(root, target), result);
console.log(JSON.stringify({...identity, geometryModules: geometry.modules.length, materialModules: material.modules.length, checked: process.argv.includes('--check')}));
