//! Launch-angle sin and cos for one turn, in the order used by Node 22's
//! Math.sin and Math.cos. The host C library and current libm can differ by
//! a last bit, which can affect a later collision. Only used at launch.
//!
//! Based on the fdlibm sine, cosine and pi/2 reduction algorithms and
//! coefficients (as in FreeBSD msun and libm 0.2.16).
// Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
//
// Developed at SunSoft, a Sun Microsystems, Inc. business.
// Permission to use, copy, modify, and distribute this
// software is freely granted, provided that this notice
// is preserved.
//
// Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
//
// Developed at SunPro, a Sun Microsystems, Inc. business.
// Permission to use, copy, modify, and distribute this
// software is freely granted, provided that this notice
// is preserved.

/// Reduce the angle to the nearest quarter-turn plus a double and a
/// low-order correction. At most four quarter-turns can be subtracted.
fn reduce(angle: f64) -> (u32, f64, f64) {
    debug_assert!((0.0..=std::f64::consts::TAU).contains(&angle));
    let high = angle.to_bits() >> 32;
    if high <= 0x3fe921fb {
        return (0, angle, 0.);
    }
    let count = if high < 0x4002d97c {
        1
    } else {
        (angle * std::f64::consts::FRAC_2_PI + 0.5) as u32
    };
    let n = f64::from(count);
    let mut r = angle - n * 1.570_796_326_734_125_6;
    let mut correction = n * 6.077_100_506_506_192e-11;
    // Subtract finer pieces close to a multiple of pi/2, where the
    // leading terms cancel.
    for (bits, part, tail) in [
        (16, 6.077_100_506_303_966e-11, 2.022_266_248_795_950_6e-21),
        (49, 2.022_266_248_711_166_5e-21, 8.478_427_660_368_9e-32),
    ] {
        let lost = (angle.to_bits() >> 52) - ((r - correction).abs().to_bits() >> 52);
        if lost <= bits {
            break;
        }
        let before = r;
        let next = n * part;
        r = before - next;
        correction = n * tail - ((before - r) - next);
    }
    let x = r - correction;
    (count, x, (r - x) - correction)
}
pub(super) fn launch_angle(angle: f64) -> (f64, f64) {
    let (quadrant, x, y) = reduce(angle);
    let z = x * x;
    let cube = z * x;
    let tail = 8.333_333_333_322_49e-3
        + z * (-1.984_126_982_985_795e-4
            + z * (2.755_731_370_707_007e-6
                + z * (-2.505_076_025_340_686_3e-8 + z * 1.589_690_995_211_55e-10)));
    let leading = -1.666_666_666_666_663_2e-1;
    let sine = if quadrant == 0 {
        x + cube * (leading + z * tail)
    } else {
        x - ((z * (0.5 * y - cube * tail) - y) - cube * leading)
    };
    let r = z
        * (4.166_666_666_666_66e-2
            + z * (-1.388_888_888_887_411e-3
                + z * (2.480_158_728_947_673e-5
                    + z * (-2.755_731_435_139_066_3e-7
                        + z * (2.087_572_321_298_175e-9 + z * -1.135_964_755_778_819_5e-11)))));
    let high = x.abs().to_bits() >> 32;
    let split = match high {
        0..0x3fd33333 => 0.,
        0x3fd33333..=0x3fe90000 => f64::from_bits((high - 0x00200000) << 32),
        _ => 0.28125,
    };
    let cosine = (1. - split) - ((0.5 * z - split) - (z * r - x * y));
    match quadrant {
        1 => (cosine, -sine),
        2 => (-sine, -cosine),
        3 => (-cosine, sine),
        _ => (sine, cosine),
    }
}
