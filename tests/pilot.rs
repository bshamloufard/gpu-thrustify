use thrustify::{
    physics::{Body, Load, Vec2},
    pilot::{observe, Pilot, FLOATS},
};

fn test_actor() -> Pilot {
    let mut floats = [0.; FLOATS];
    floats[0] = 120.;
    for (i, x) in floats[1..4969].iter_mut().enumerate() {
        *x = (i as f32).sin() * 0.04;
    }
    let bytes = floats
        .into_iter()
        .flat_map(f32::to_le_bytes)
        .collect::<Vec<_>>();
    Pilot::parse(&bytes).unwrap()
}

#[test]
fn hidden_conditions_never_enter_the_input_packet() {
    let m = test_actor();
    let mut a = Body::default();
    let mut b = a;
    b.broken = 1;
    let mut ha = m.initial;
    let mut hb = ha;
    let mut last = m.prior;
    for _ in 0..48 {
        let xa = observe(a.pose(), last);
        let xb = observe(b.pose(), last);
        assert_eq!(xa, xb);
        let mut cmd = m.request(&xa, &mut ha);
        assert_eq!(cmd, m.request(&xb, &mut hb));
        assert_eq!(ha, hb);
        cmd[0] = 0.;
        a.step(cmd, None);
        b.step(cmd, None);
        last = cmd;
    }
    last[0] = 0.75;
    a.step(last, None);
    b.step(last, None);
    assert_ne!(a.pose(), b.pose());
    assert_eq!(observe(b.pose(), last)[7], 0.75);
    a = Body::default();
    b = a;
    b.broken = 255;
    b.gravity = 5.;
    b.half = Vec2::new(2., 1.);
    b.set_load(Load {
        mass: 0.25,
        at: Vec2::new(0.5, 0.),
    });
    assert_eq!(observe(a.pose(), last), observe(b.pose(), last));
}

#[test]
fn bad_weights_fail_closed() {
    assert!(Pilot::parse(&[1; 8]).is_err());
    let mut bytes = vec![0; FLOATS * 4];
    assert!(Pilot::parse(&bytes).is_err());
    bytes[..4].copy_from_slice(&60_f32.to_le_bytes());
    bytes[400..404].copy_from_slice(&f32::NAN.to_le_bytes());
    assert!(Pilot::parse(&bytes).is_err());
}
