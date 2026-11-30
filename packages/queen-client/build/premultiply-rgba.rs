// Regenerate with rustc 1.94.1 and the wasm32-unknown-unknown target:
// rustc premultiply-rgba.rs --edition 2021 --crate-type=cdylib \
//   --target wasm32-unknown-unknown -O -C opt-level=z -C panic=abort \
//   -C strip=symbols -C link-arg=-zstack-size=0 -o /tmp/premultiply-rgba.wasm
// Base64-encode the result for src/head/nodal2d/premultiply-rgba.mjs.

#![no_std]
use core::arch::wasm32::*;
use core::panic::PanicInfo;

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

// The caller supplies whole RGBA quads inside the exported memory.
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn rgba_simd(mut ptr: *mut u8, mut bytes: usize) {
    let alpha_lanes = u8x16(3, 3, 3, 3, 7, 7, 7, 7, 11, 11, 11, 11, 15, 15, 15, 15);
    let alpha_mask = u8x16(0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255);
    let bias = u16x8_splat(128);
    while bytes >= 16 {
        let pixels = v128_load(ptr.cast::<v128>());
        let alpha = u8x16_swizzle(pixels, alpha_lanes);
        let low = u16x8_add(
            u16x8_mul(
                u16x8_extend_low_u8x16(pixels),
                u16x8_extend_low_u8x16(alpha),
            ),
            bias,
        );
        let high = u16x8_add(
            u16x8_mul(
                u16x8_extend_high_u8x16(pixels),
                u16x8_extend_high_u8x16(alpha),
            ),
            bias,
        );
        // Round each product divided by 255, then restore the original alpha.
        let premultiplied = u8x16_narrow_i16x8(
            u16x8_shr(u16x8_add(low, u16x8_shr(low, 8)), 8),
            u16x8_shr(u16x8_add(high, u16x8_shr(high, 8)), 8),
        );
        v128_store(
            ptr.cast::<v128>(),
            v128_bitselect(pixels, premultiplied, alpha_mask),
        );
        ptr = ptr.add(16);
        bytes -= 16;
    }
}
