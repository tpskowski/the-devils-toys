use super::*;

#[test]
fn rounds_like_json_even_at_half_steps_and_signed_zero() {
    assert_eq!(coordinate(-0.000001).to_bits(), 0f64.to_bits());
    assert_eq!(coordinate(-0.000005).to_bits(), 0f64.to_bits());
    assert_eq!(coordinate(-0.000009), -0.00001);
    assert_eq!(coordinate(0.000005), 0.00001);
}

#[test]
fn launch_matches_node_near_quarter_turns_and_rounding_boundaries() {
    // Node 22.23.5 Math.sin and Math.cos, represented as double bits so
    // a one-bit drift does not hide behind decimal formatting.
    for (angle, sine, cosine) in [
        (0x3ff3c66ba90ceb61, 0x3fee3900be4b4156, 0x3fd5084ac01c4fca),
        (0x4012303fa976fdde, 0xbfef905fc1c8d560, 0xbfc50efbdfb88d33),
        (0x4015b4e36c40bdac, 0xbfe82db29050a288, 0x3fe4f63ce3d4ca68),
        (0x3ff921fb54442d18, 0x3ff0000000000000, 0x3c91a62633145c07),
        (0x400921fb54442d18, 0x3ca1a62633145c07, 0xbff0000000000000),
        (0x401921fb54442d18, 0xbcb1a62633145c07, 0x3ff0000000000000),
    ] {
        let (s, c) = angles::launch_angle(f64::from_bits(angle));
        assert_eq!((s.to_bits(), c.to_bits()), (sine, cosine));
    }
}

#[test]
fn both_pentagonal_ends_of_the_d7_follow_the_original_wire_format() {
    let die = json!({"dice":[{"shape":7}]});
    for (seed, face, count, last) in [
        (
            1,
            5,
            92,
            [1.17275, -3.47088, 0.31499, 0., 0., -0.82311, 0.56788],
        ),
        (
            6,
            6,
            82,
            [4.30306, 0.3889, 0.315, -0.83789, 0.54584, 0., 0.],
        ),
    ] {
        let value = simulate(&die, Some(seed)).unwrap();
        assert_eq!(value["faces"], json!([face]));
        let frames = value["replay"]["frames"].as_array().unwrap();
        assert_eq!(frames.len(), count);
        assert_eq!(frames.last(), Some(&json!(last)));
    }
}

#[test]
fn only_the_final_rotation_needs_more_precision_at_the_cocked_threshold() {
    let die = json!({"shape":20});
    let (_, reader) = Hull::die(&die, 0.55).unwrap();
    let roll = simulate(&json!({"dice":[die]}), Some(1735467527)).unwrap();
    assert_eq!(roll["faces"], json!([3]));
    let last = roll["replay"]["frames"].as_array().unwrap().last().unwrap();
    let pose = serde_json::from_value::<[f64; 7]>(last.clone()).unwrap();
    let rounded = pose.map(coordinate);
    assert_eq!(
        rounded,
        [
            5.53546, -3.02624, 0.4593, -0.70489, 0.66919, -0.21412, -0.09728
        ]
    );
    let q = |v: [f64; 7]| Q(v[3], v[4], v[5], v[6]);
    assert_eq!(reader.face(q(rounded)), None);
    assert_eq!(reader.face(q(rounded).normalized()), Some(3));
    assert_eq!(reader.face(q(pose)), Some(3));
    assert_eq!(reader.face(q(pose).normalized()), Some(3));
}

#[test]
fn invalid_inputs_and_timeouts_return_errors_without_selecting_faces() {
    let die = json!({"shape":6});
    let invalid = json!({"shape":6,"custom":{"geometry":{
        "vertices":[[0,0,0],[1,0,0],[0,1,0],[0,0,1]],
        "faces":[[0,1,2],[0,2,3],[1,3,2],[0,3,99]]
    }}});
    for data in [
        json!({"dice":[]}),
        json!({"dice":[invalid]}),
        json!({"dice":[die],"fixed":{"width":1}}),
        json!({"dice":[die],"fixed":{"dice":[{"die":die,"pose":[0,0,0,0,0,0,0]}]}}),
        json!({"dice":[die],"fixed":{"dice":[{"die":die,"pose":[0,0,0,0,0,0,1]}]}}),
        json!({"dice":vec![&die;40],"fixed":{"dice":[{"die":die,"pose":[0,0,1,0,0,0,1]}]}}),
    ] {
        assert!(simulate(&data, Some(1)).is_err());
    }
    let err = until(&json!({"dice":[die]}), Some(1), Instant::now()).unwrap_err();
    assert!(err.to_string().contains("timed out"));
}
