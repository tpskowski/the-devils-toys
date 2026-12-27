//! Bounded image decoding for private thumbnails and sanitized theme assets.
use anyhow::{Result, bail, ensure};
use image::{
    DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits,
    codecs::{png::PngDecoder, webp::WebPDecoder},
};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{BufReader, Cursor, Seek, Write},
    path::Path,
};

fn limits() -> Limits {
    let mut limits = Limits::default();
    limits.max_alloc = Some(384 * 1024 * 1024);
    limits.max_image_width = Some(32768);
    limits.max_image_height = Some(32768);
    limits
}
fn read(reader: impl std::io::BufRead + Seek, max: u64, rotate: bool) -> Result<DynamicImage> {
    let mut reader = ImageReader::new(reader).with_guessed_format()?;
    reader.limits(limits());
    let mut decoder = reader.into_decoder()?;
    let (w, h) = decoder.dimensions();
    ensure!(
        w > 0
            && h > 0
            && u64::from(w) * u64::from(h) <= max
            && decoder.total_bytes() <= 384 * 1024 * 1024,
        "Image dimensions are too large."
    );
    let orientation = if rotate {
        Some(decoder.orientation()?)
    } else {
        None
    };
    let mut image = DynamicImage::from_decoder(decoder)?;
    if let Some(orientation) = orientation {
        image.apply_orientation(orientation);
    }
    Ok(image)
}
pub fn metadata(bytes: &[u8], max: u64) -> Result<Value> {
    let fmt = image::guess_format(bytes)?;
    let (width, height) = ImageReader::with_format(Cursor::new(bytes), fmt).into_dimensions()?;
    ensure!(
        u64::from(width) * u64::from(height) <= max,
        "Image dimensions are too large."
    );
    let (name, animated) = match fmt {
        ImageFormat::Png => ("png", PngDecoder::new(Cursor::new(bytes))?.is_apng()?),
        ImageFormat::WebP => (
            "webp",
            WebPDecoder::new(Cursor::new(bytes))?.has_animation(),
        ),
        ImageFormat::Jpeg => ("jpeg", false),
        _ => bail!("Expected a PNG, JPEG or WebP image."),
    };
    Ok(json!({"width":width,"height":height,"format":name,"pages":if animated{2}else{1}}))
}
pub fn sanitize(bytes: &[u8], max: u64) -> Result<Vec<u8>> {
    let mut clean = Cursor::new(Vec::new());
    let fmt = image::guess_format(bytes)?;
    read(Cursor::new(bytes), max, false)?.write_to(&mut clean, fmt)?;
    Ok(clean.into_inner())
}
/// Pick the span with the most visible edges and colour variation. Keep
/// the centre on a tie. A small sampling grid bounds the work even for
/// very tall scans and very wide maps. Never sample hidden RGB under alpha.
fn attention(source: &fast_image_resize::images::ImageRef, vertical: bool, fraction: f64) -> f64 {
    let along = (32. / fraction).ceil().min(1024.) as usize;
    let span = ((along as f64 * fraction).round() as usize).clamp(1, along);
    const ACROSS: usize = 32;
    let (w, h) = (source.width() as usize, source.height() as usize);
    let channels = source.pixel_type().size();
    let sample = |x: usize, y: usize| {
        let p = &source.buffer()[(y * w + x) * channels..];
        let a = if channels == 4 { i32::from(p[3]) } else { 255 };
        let channel = |v: u8| (i32::from(v) * a + 127) / 255;
        [channel(p[0]), channel(p[1]), channel(p[2]), a]
    };
    let contrast =
        |p: [i32; 4], q: [i32; 4]| p.iter().zip(q).map(|(a, b)| (a - b).abs()).sum::<i32>();
    let mut scores = vec![0.; along];
    let mut prev = [[0; 4]; ACROSS];
    for (i, score) in scores.iter_mut().enumerate() {
        let mut last = [0; 4];
        for (j, previous) in prev.iter_mut().enumerate() {
            let pos = |k: usize, n: usize, d: usize| (2 * k + 1) * d / (2 * n);
            let (x, y) = if vertical {
                (pos(j, ACROSS, w), pos(i, along, h))
            } else {
                (pos(i, along, w), pos(j, ACROSS, h))
            };
            let p = sample(x, y);
            let edge = if i > 0 { contrast(*previous, p) } else { 0 }
                + if j > 0 { contrast(last, p) } else { 0 };
            let chroma = (p[0] - p[1]).abs() + (p[1] - p[2]).abs() + (p[2] - p[0]).abs();
            *score += f64::from(edge * 4 + chroma);
            last = p;
            *previous = p;
        }
    }
    // Weight the middle of a candidate so a detail won't sit on its edge.
    let mut best = f64::NEG_INFINITY;
    let mut offset = (1. - fraction) * 0.5;
    for (i, windows) in scores.windows(span).enumerate() {
        let centre = (i as f64 + span as f64 / 2.) / along as f64;
        let energy = windows
            .iter()
            .enumerate()
            .map(|(j, e)| {
                let rel = (2. * j as f64 + 1.) / span as f64 - 1.;
                e * (1. - 0.65 * rel * rel)
            })
            .sum::<f64>();
        let value = (1. + energy) * (1. - 0.2 * (centre - 0.5).powi(2));
        if value > best {
            best = value;
            offset = (centre - 0.5 * fraction).clamp(0., 1. - fraction)
        }
    }
    offset
}

pub fn thumbnail(source: &Path, output: &Path) -> Result<()> {
    use fast_image_resize::{
        PixelType, ResizeOptions, Resizer,
        images::{Image, ImageRef},
    };
    use webp_lossy::{Config, Encoder};
    let image = read(BufReader::new(File::open(source)?), 80_000_000, true)?;
    let (w, h) = (image.width(), image.height());
    let (width, height) = (w.min(240), h.min(150));
    let (bytes, kind) = if image.color().has_alpha() {
        (image.into_rgba8().into_raw(), PixelType::U8x4)
    } else {
        (image.into_rgb8().into_raw(), PixelType::U8x3)
    };
    let pixels = ImageRef::new(w, h, &bytes, kind)?;
    let (left, top, crop_width, crop_height) = match (w * height).cmp(&(width * h)) {
        std::cmp::Ordering::Greater => {
            let window = f64::from(width * h) / f64::from(height);
            let fraction = window / f64::from(w);
            let start = attention(&pixels, false, fraction) * f64::from(w);
            (start.min(f64::from(w) - window), 0., window, f64::from(h))
        }
        std::cmp::Ordering::Less => {
            let window = f64::from(height * w) / f64::from(width);
            let fraction = window / f64::from(h);
            let start = attention(&pixels, true, fraction) * f64::from(h);
            (0., start.min(f64::from(h) - window), f64::from(w), window)
        }
        std::cmp::Ordering::Equal => (0., 0., f64::from(w), f64::from(h)),
    };
    let mut thumbnail = Image::new(width, height, kind);
    Resizer::new().resize(
        &pixels,
        &mut thumbnail,
        &ResizeOptions::new().crop(left, top, crop_width, crop_height),
    )?;
    let encoder = Encoder::new(Config::new(78.0));
    let webp = if kind == PixelType::U8x4 {
        encoder.encode_rgba(width, height, thumbnail.buffer())?
    } else {
        encoder.encode_rgb(width, height, thumbnail.buffer())?
    };
    File::create_new(output)?.write_all(&webp)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn choose_visible_detail_over_the_middle_in_both_orientations() {
        let tmp = tempfile::tempdir().unwrap();
        for (w, h) in [(900, 350), (500, 1500)] {
            let image = image::RgbaImage::from_fn(w, h, |x, y| {
                let on_target = if w > h {
                    x < 115 && y > 100 && y < 215
                } else {
                    y > 1380 && x > 200 && x < 315
                };
                if on_target {
                    image::Rgba([224, 25, 14, 255])
                } else if x % 2 == 0 {
                    image::Rgba([255, 255, 255, 0])
                } else {
                    image::Rgba([0, 0, 0, 0])
                }
            });
            let src = tmp.path().join(format!("{w}.png"));
            let dest = src.with_extension("webp");
            image.save(&src).unwrap();
            thumbnail(&src, &dest).unwrap();
            let thumb = image::open(dest).unwrap().into_rgba8();
            assert_eq!(thumb.dimensions(), (240, 150));
            assert!(
                thumb
                    .pixels()
                    .filter(|p| p.0[0] > 180 && p.0[3] > 180)
                    .count()
                    > 800
            );
            assert!(thumb.pixels().filter(|p| p.0[3] == 0).count() > 30000);
        }
    }

    #[test]
    fn no_enlargement_even_for_extreme_aspect_ratios() {
        let tmp = tempfile::tempdir().unwrap();
        for (w, h) in [
            (1, 1),
            (240, 1),
            (1, 32_768),
            (32_768, 1),
            (239, 301),
            (301, 149),
            (162, 800),
        ] {
            let src = tmp.path().join(format!("{w}x{h}.png"));
            let dest = src.with_extension("webp");
            DynamicImage::new_luma8(w, h).save(&src).unwrap();
            thumbnail(&src, &dest).unwrap();
            assert_eq!(
                image::image_dimensions(&dest).unwrap(),
                (w.min(240), h.min(150))
            );
        }
    }

    #[test]
    fn reencode_and_bound() {
        let mut raw = Cursor::new(Vec::new());
        DynamicImage::new_rgb8(400, 200)
            .write_to(&mut raw, ImageFormat::Png)
            .unwrap();
        raw.write_all(b"trailing marker").unwrap();
        assert!(metadata(raw.get_ref(), 100).is_err());
        assert_eq!(metadata(raw.get_ref(), 80000).unwrap()["width"], 400);
        let clean = sanitize(raw.get_ref(), 80000).unwrap();
        assert!(!clean.ends_with(b"trailing marker"));
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("image.png");
        let out = tmp.path().join("small.webp");
        std::fs::write(&src, clean).unwrap();
        thumbnail(&src, &out).unwrap();
        assert_eq!(image::image_dimensions(&out).unwrap(), (240, 150));
    }
}
