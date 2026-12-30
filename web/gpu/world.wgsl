// Shared storage layout with layout.ts. See src/physics.rs for the scalar verifier.
struct World {
    c: vec2f,
    v: vec2f,
    angle: f32,
    spin: f32,
    q: vec2f,
    mass: f32,
    inertia: f32,
    gravity: f32,
    broken: u32,
    extent: vec2f,
    tick: u32,
    dwell: u32,
    valid: u32,
    settled: u32,
    lastPosition: vec2f,
    lastAngle: f32,
    contact: u32,
}
@group(0) @binding(0) var<storage, read_write> histories: array<Pilot>;
@group(0) @binding(1) var<storage, read_write> worlds: array<World>;

const POINTS = array(
    vec2f(-.5, -1./6.), vec2f(.5, -1./6.),
    vec2f(-.5, 1./6.), vec2f(.5, 1./6.),
    vec2f(-.5, -1./6. - 5./144.),
);
const FORCES = array(
    vec2f(0., 8.), vec2f(0., 8.), vec2f(0., -8.), vec2f(0., -8.),
    vec2f(6.928203, -4.), vec2f(-6.928203, -4.), vec2f(6.928203, 4.), vec2f(-6.928203, 4.),
);
const NORMALS = array(vec2f(1., 0.), vec2f(-1., 0.), vec2f(0., 1.), vec2f(0., -1.));
const DT = 1. / 240.;
const TRAVEL = 0.025;

fn perp(v: vec2f) -> vec2f {
    return vec2f(-v.y, v.x);
}

fn rotation(angle: f32) -> mat2x2f {
    let axis = vec2f(cos(angle), sin(angle));
    return mat2x2f(axis, perp(axis));
}

fn position(w: World) -> vec2f {
    return w.c - rotation(w.angle) * w.q;
}

fn cross2(a: vec2f, b: vec2f) -> f32 {
    return a.x * b.y - a.y * b.x;
}

struct Contact {
    arm: vec2f,
    bounce: f32,
    normal: f32,
    friction: f32,
}

fn pointVelocity(w: ptr<function, World>, arm: vec2f) -> vec2f {
    return w.v + perp(arm) * w.spin;
}

fn impulse(w: ptr<function, World>, arm: vec2f, force: vec2f) {
    w.v += force * (1. / w.mass);
    w.spin += cross2((w.c + arm) - w.c, force) / w.inertia;
}

fn solve(w: ptr<function, World>, c: ptr<function, Contact>, n: vec2f) {
    let t = perp(n);
    let a = cross2(c.arm, n);
    let b = cross2(c.arm, t);
    let mn = 1. / (1. / w.mass + a * a / w.inertia);
    let mt = 1. / (1. / w.mass + b * b / w.inertia);
    let normal = max(0., c.normal + (c.bounce - dot(pointVelocity(w, c.arm), n)) * mn);
    impulse(w, c.arm, n * (normal - c.normal));
    c.normal = normal;
    let limit = 0.4 * normal;
    let friction = clamp(c.friction - dot(pointVelocity(w, c.arm), t) * mt, -limit, limit);
    impulse(w, c.arm, t * (friction - c.friction));
    c.friction = friction;
}

fn resolve(w: ptr<function, World>) {
    let r = rotation(w.angle);
    for (var wall = 0u; wall < 4u; wall++) {
        let n = NORMALS[wall];
        let gap = dot(w.c, n) + abs(dot(w.extent, n));
        var depth = 0.;
        var count = 0u;
        var points: array<Contact, 5>;
        for (var i = 0u; i < 5u; i++) {
            let arm = r * (POINTS[i] - w.q);
            let distance = gap + dot(arm, n);
            if distance > 2e-6 { continue; }
            depth = max(depth, -distance);
            let speed = dot(pointVelocity(w, arm), n);
            let bounce = select(0., -0.12 * speed, speed < -0.25);
            points[count] = Contact(arm, bounce, 0., 0.);
            count++;
        }
        if count == 0u { continue; }
        w.contact = 1u;
        w.c += n * min(TRAVEL, depth);
        for (var k = 0u; k < 8u; k++) {
            for (var j = 0u; j < count; j++) {
                solve(w, &points[j], n);
            }
        }
    }
}

fn integrate(w: ptr<function, World>, id: u32) {
    var force = vec2f(0.);
    var torque = 0.;
    for (var i = 0u; i < 8u; i++) {
        if (w.broken & (1u << i)) == 0u {
            let applied = FORCES[i] * clamp(histories[id].input[7u + i], 0., 1.);
            force += applied;
            torque += cross2(POINTS[i % 4u] - w.q, applied);
        }
    }
    w.v += (rotation(w.angle) * force * (1. / w.mass) + vec2f(0., w.gravity)) * DT;
    w.spin += torque / w.inertia * DT;
    let radius = 0.54 + length(w.q);
    let travel = (length(w.v) + radius * abs(w.spin)) * DT;
    w.contact = 0u;
    if all(abs(w.c) + radius + travel < w.extent) {
        w.c += w.v * DT;
        w.angle += w.spin * DT;
        return;
    }
    let parts = u32(clamp(ceil(travel / TRAVEL), 1., 64.));
    for (var j = 0u; j < parts; j++) {
        w.c += w.v * (DT / f32(parts));
        w.angle += w.spin * (DT / f32(parts));
        resolve(w);
    }
}

fn sample(w: ptr<function, World>, id: u32) {
    let offset = rotation(w.angle) * w.q;
    let p = w.c - offset;
    let v = w.v - perp(offset) * w.spin;
    let tau = 6.28318530718;
    let angle = abs(w.angle) % tau;
    let valid = length(p) * 144. <= 1. && length(v) * 144. <= 2.
        && degrees(min(angle, tau - angle)) <= 1. && degrees(abs(w.spin)) <= 2. && w.contact == 0u;
    w.dwell = select(0u, w.dwell + 1u, valid && w.valid != 0u);
    w.valid = u32(valid);
    if w.dwell == 240u && w.settled == 0u && w.tick <= 1200u {
        w.settled = w.tick;
    }
    let e = -asinh(p / 0.02);
    let speed = asinh(v / 0.25);
    histories[id].input[0] = e.x;
    histories[id].input[1] = e.y;
    histories[id].input[2] = speed.x;
    histories[id].input[3] = speed.y;
    histories[id].input[4] = sin(w.angle);
    histories[id].input[5] = cos(w.angle);
    histories[id].input[6] = asinh(w.spin * 0.5);
}

@compute @workgroup_size(32)
fn start(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= arrayLength(&worlds) { return; }
    var w = worlds[id.x];
    sample(&w, id.x);
    worlds[id.x] = w;
}

@compute @workgroup_size(32)
fn advance(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= arrayLength(&worlds) { return; }
    var w = worlds[id.x];
    w.lastPosition = position(w);
    w.lastAngle = w.angle;
    w.tick++;
    integrate(&w, id.x);
    sample(&w, id.x);
    worlds[id.x] = w;
}
