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
