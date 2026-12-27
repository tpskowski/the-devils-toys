//! Bounded image decoding for private thumbnails and sanitized theme assets.
use anyhow::{Result, bail, ensure};
use image::{
    DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits,
    codecs::{png::PngDecoder, webp::WebPDecoder},
    imageops::FilterType,
};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{BufReader, BufWriter, Cursor, Seek, Write},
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
pub fn thumbnail(source: &Path, output: &Path) -> Result<()> {
    let image = read(BufReader::new(File::open(source)?), 80_000_000, true)?;
    let width = image.width().min(240);
    let height = image.height().min(150);
    let thumbnail = image.resize_to_fill(width, height, FilterType::Lanczos3);
    let mut file = BufWriter::new(File::create_new(output)?);
    thumbnail.write_to(&mut file, ImageFormat::WebP)?;
    file.flush()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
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
