use devils_archives::*;
use std::{collections::BTreeMap, fs, io::Cursor};

const LIMITS: Limits = Limits {
    entries: 10,
    bytes: 2 << 20,
};

#[test]
fn snapshot_and_author_export_round_trip() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let data = vec![17; 1024 * 1024 + 1];
    fs::create_dir(root.join("files")).unwrap();
    fs::write(root.join("files/one"), &data).unwrap();
    let text = "# A campaign\n🙂";
    let manifest = serde_json::json!({"maps/α.png":{"upload":"one","stored":true},"wiki/one.md":{"text":text}});
    fs::write(root.join("plan.json"), manifest.to_string()).unwrap();
    let bytes = pack_job(root).unwrap();
    assert!(bytes > data.len() as u64);
    let mut reader = open_file(&root.join("campaign.zip"), LIMITS).unwrap();
    assert_eq!(
        reader.entries().map(|f| f.method).collect::<Vec<_>>(),
        vec![0, 8]
    );
    assert_eq!(reader.size, (data.len() + text.len()) as u64);
    let dest = root.join("out");
    reader.extract(&dest).unwrap();
    assert_eq!(fs::read(dest.join("maps/α.png")).unwrap(), data);
    assert_eq!(fs::read_to_string(dest.join("wiki/one.md")).unwrap(), text);
    assert!(reader.extract(&dest).is_err());
    assert!(pack_job(root).is_err());
    let mut output = Cursor::new(Vec::new());
    write_directory(&dest, &mut output, LIMITS).unwrap();
    assert_eq!(
        output.into_inner(),
        fs::read(root.join("campaign.zip")).unwrap()
    );
}

#[test]
fn rejects_unsafe_names_and_file_references() {
    for bad in [
        "../file",
        "/root",
        "a//b",
        "d:/a",
        "D:\\x",
        "x\\..\\x",
        "foo\0/ok",
        "bad/CON.txt",
        "./x",
        "a/.",
        "a/..",
        "a. ",
        "nul",
        "a:b",
    ] {
        assert!(checked_name(bad).is_err(), "{bad}");
    }
    let tmp = tempfile::tempdir().unwrap();
    for src in ["subdir/upload", "..", "../upload", r"subdir\file"] {
        let plan = BTreeMap::from([(
            "valid.txt".to_string(),
            Source::Upload {
                upload: src.to_string(),
                stored: false,
            },
        )]);
        assert!(write_plan(&plan, tmp.path(), &mut Cursor::new(Vec::new())).is_err());
    }
}

#[test]
fn bounds_before_and_during_decompression() {
    let files = BTreeMap::from([
        ("one".into(), vec![1; 65536]),
        ("two".into(), vec![2; 65536]),
    ]);
    let original = write_bytes(&files).unwrap();
    assert_eq!(
        CheckedZip::open(Cursor::new(&original), LIMITS)
            .unwrap()
            .into_files()
            .unwrap(),
        files
    );
    for limits in [
        Limits {
            entries: 1,
            ..LIMITS
        },
        Limits {
            bytes: 131071,
            ..LIMITS
        },
    ] {
        assert!(CheckedZip::open(Cursor::new(&original), limits).is_err());
    }
    let directory = original
        .windows(4)
        .position(|x| x == b"PK\x01\x02")
        .unwrap();
    for i in [30, directory + 46] {
        let mut bad = original.clone();
        bad[i..i + 3].copy_from_slice(b"../");
        assert!(CheckedZip::open(Cursor::new(bad), LIMITS).is_err());
    }
    let mut bad = original.clone();
    bad[22..26].copy_from_slice(&1u32.to_le_bytes());
    bad[directory + 24..directory + 28].copy_from_slice(&1u32.to_le_bytes());
    let tmp = tempfile::tempdir().unwrap();
    let out = tmp.path().join("out");
    assert!(
        CheckedZip::open(Cursor::new(bad), LIMITS)
            .and_then(|mut zip| zip.extract(&out))
            .is_err()
    );
    assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 0);
    assert!(CheckedZip::open(Cursor::new(&original[..original.len() - 10]), LIMITS).is_err());
}

#[test]
fn tarball_limits_have_to_hold_during_gzip_decode() {
    use flate2::{Compression, write::GzEncoder};
    let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
    let mut header = tar::Header::new_gnu();
    header.set_size(65536);
    header.set_mode(0o644);
    header.set_cksum();
    tar.append_data(&mut header, "repo/system.json", &vec![45; 65536][..])
        .unwrap();
    let gz = tar.into_inner().unwrap().finish().unwrap();
    assert_eq!(
        read_tar_gz(&gz, LIMITS).unwrap()["repo/system.json"].len(),
        65536
    );
    assert!(
        read_tar_gz(
            &gz,
            Limits {
                bytes: 65535,
                ..LIMITS
            }
        )
        .is_err()
    );
}

#[test]
fn accepts_legacy_zip_clock_skew_without_ignoring_other_header_differences() {
    let files = BTreeMap::from([
        ("one".into(), vec![17; 8192]),
        ("two".into(), vec![19; 12288]),
    ]);
    let mut old = write_bytes(&files).unwrap();
    let offsets = |sig: &[u8]| {
        old.windows(4)
            .enumerate()
            .filter(|(_, s)| *s == sig)
            .map(|(i, _)| i)
            .collect::<Vec<_>>()
    };
    let local = offsets(b"PK\x03\x04");
    let directory = offsets(b"PK\x01\x02");
    assert_eq!(local.len(), 2);
    assert_eq!(directory.len(), 2);
    // A ZIP written by fflate as the DOS timestamp changes, including
    // midnight. The two entries can cross different clock boundaries.
    old[directory[0] + 12..directory[0] + 14].copy_from_slice(&1u16.to_le_bytes());
    let midnight = zip::DateTime::from_date_and_time(2026, 12, 31, 23, 59, 58).unwrap();
    old[local[1] + 10..local[1] + 12].copy_from_slice(&midnight.timepart().to_le_bytes());
    old[local[1] + 12..local[1] + 14].copy_from_slice(&midnight.datepart().to_le_bytes());
    let next = zip::DateTime::from_date_and_time(2027, 1, 1, 0, 0, 0).unwrap();
    old[directory[1] + 14..directory[1] + 16].copy_from_slice(&next.datepart().to_le_bytes());
    assert_eq!(
        CheckedZip::open(Cursor::new(&old), LIMITS)
            .unwrap()
            .into_files()
            .unwrap(),
        files
    );

    for at in [0, 6, 8, 14, 18, 22, 30] {
        let mut bad = old.clone();
        bad[local[1] + at] ^= 1;
        assert!(
            CheckedZip::open(Cursor::new(&bad), LIMITS).is_err(),
            "offset {at}"
        );
    }
    let mut bad = old.clone();
    bad[local[0] + 12..local[0] + 14].fill(0);
    assert!(CheckedZip::open(Cursor::new(&bad), LIMITS).is_err());
    let mut bad = old.clone();
    bad[local[0] + 14] ^= 1;
    bad[directory[0] + 16] ^= 1;
    assert!(
        CheckedZip::open(Cursor::new(&bad), LIMITS)
            .and_then(CheckedZip::into_files)
            .is_err()
    );
}

#[test]
fn streaming_zip64_descriptors_and_directory_limits() {
    use std::io::Write;
    use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};
    let mut writer = ZipWriter::new_stream(Vec::new());
    // Exercise ZIP64 offsets and streaming descriptors with a small payload.
    writer.set_raw_zip64_extensible_data_sector(Box::new([]));
    let mut files = BTreeMap::new();
    for (name, method) in [
        ("a", CompressionMethod::Stored),
        ("b", CompressionMethod::Deflated),
    ] {
        writer
            .start_file(
                name,
                SimpleFileOptions::default()
                    .compression_method(method)
                    .large_file(true),
            )
            .unwrap();
        let payload = vec![name.as_bytes()[0]; 4096];
        writer.write_all(&payload).unwrap();
        files.insert(name.to_owned(), payload);
    }
    let mut bytes = writer.finish().unwrap().into_inner();
    assert_eq!(bytes.windows(4).filter(|x| *x == b"PK\x07\x08").count(), 2);
    let eocd = bytes.len() - 22;
    let locator = eocd - 20;
    assert_eq!(&bytes[locator..locator + 4], b"PK\x06\x07");
    // The ordinary directory fields can be sentinels, even below 4 GiB.
    bytes[eocd + 8..eocd + 20].fill(0xff);
    for skew in [false, true] {
        if skew {
            bytes[10] ^= 1;
        }
        let archive = CheckedZip::open(Cursor::new(&bytes), LIMITS).unwrap();
        assert_eq!(archive.into_files().unwrap(), files);
        assert!(
            CheckedZip::open(
                Cursor::new(&bytes),
                Limits {
                    entries: 1,
                    ..LIMITS
                }
            )
            .is_err()
        );
        let mut missing = bytes.clone();
        missing[locator] = 0;
        assert!(CheckedZip::open(Cursor::new(&missing), LIMITS).is_err());
        let mut broken = bytes.clone();
        let descriptor = bytes.windows(4).position(|x| x == b"PK\x07\x08").unwrap();
        broken[descriptor + 4] ^= 1;
        assert!(CheckedZip::open(Cursor::new(&broken), LIMITS).is_err());
    }
}

#[test]
fn streaming_32_and_64_bit_descriptors_work_without_signatures() {
    use std::io::Write;
    use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};
    for large in [false, true] {
        let mut writer = ZipWriter::new_stream(Vec::new());
        writer
            .start_file(
                "note.txt",
                SimpleFileOptions::default()
                    .compression_method(CompressionMethod::Deflated)
                    .large_file(large),
            )
            .unwrap();
        let content = "A portable note 🌦️".as_bytes();
        writer.write_all(content).unwrap();
        let mut bytes = writer.finish().unwrap().into_inner();
        let marker = bytes.windows(4).position(|v| v == b"PK\x07\x08").unwrap();
        let directory = bytes.windows(4).position(|v| v == b"PK\x01\x02").unwrap();
        assert_eq!(directory - marker, if large { 24 } else { 16 });
        assert_eq!(
            CheckedZip::open(Cursor::new(&bytes), LIMITS)
                .unwrap()
                .into_files()
                .unwrap()["note.txt"],
            content
        );
        // Omit only the optional marker. Keep both copies of the sizes and CRC.
        bytes.drain(marker..marker + 4);
        let end = bytes.len() - 22;
        bytes[end + 16..end + 20].copy_from_slice(&((directory - 4) as u32).to_le_bytes());
        assert_eq!(
            CheckedZip::open(Cursor::new(&bytes), LIMITS)
                .unwrap()
                .into_files()
                .unwrap()["note.txt"],
            content
        );
        for delta in [0, 4, if large { 12 } else { 8 }] {
            let mut bad = bytes.clone();
            bad[marker + delta] ^= 1;
            assert!(CheckedZip::open(Cursor::new(&bad), LIMITS).is_err());
        }
    }
}
