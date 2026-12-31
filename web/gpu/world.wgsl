// The physics of src/physics.rs and the score of src/score.rs. Lengths in button widths.
const DT = 1. / 240.;
const HOLD_TICKS = 240u;
const DEADLINE_TICKS = 1200u;
const BUTTON_WIDTH_PX = 144.;
const TAU = 6.28318530718;

const FOOT_DISTANCE = 0.54;
const TOLERANCE = 2e-6;
const MAX_TRAVEL = 0.025;
const MAX_SUBSTEPS = 64.;
const SOLVER_PASSES = 8u;
const FRICTION = 0.4;
const RESTITUTION = 0.12;
const MIN_BOUNCE_SPEED = 0.25;

const WALL_NORMALS = array(vec2f(1., 0.), vec2f(-1., 0.), vec2f(0., 1.), vec2f(0., -1.));
// The four corners, which carry the jets, and the foot.
const CONTACT_POINTS = array(
    vec2f(-.5, -1./6.), vec2f(.5, -1./6.),
    vec2f(-.5, 1./6.), vec2f(.5, 1./6.),
    vec2f(-.5, -1./6. - 5./BUTTON_WIDTH_PX),
);
const JET_FORCES = array(
    vec2f(0., 8.), vec2f(0., 8.), vec2f(0., -8.), vec2f(0., -8.),
    vec2f(6.928203, -4.), vec2f(-6.928203, -4.), vec2f(6.928203, 4.), vec2f(-6.928203, 4.),
);

struct World {
    centerOfMass: vec2f,
    velocity: vec2f,
    angle: f32,
    spin: f32,
    massOffset: vec2f,
    mass: f32,
    inertia: f32,
    gravity: f32,
    brokenJets: u32,
    halfViewport: vec2f,
    tick: u32,
    holdTicks: u32,
    atRest: u32,
    settled: u32,
    lastPosition: vec2f,
    lastAngle: f32,
    touching: u32,
}
@group(0) @binding(1) var<storage, read_write> worlds: array<World>;

@compute @workgroup_size(32)
fn start(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= arrayLength(&worlds) { return; }
    var world = worlds[id.x];
    scoreAndObserve(&world, id.x);
    worlds[id.x] = world;
}

@compute @workgroup_size(32)
fn advance(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= arrayLength(&worlds) { return; }
    var world = worlds[id.x];
    advanceOneTick(&world, id.x);
    worlds[id.x] = world;
}

fn advanceOneTick(world: ptr<function, World>, index: u32) {
    world.lastPosition = position(*world);
    world.lastAngle = world.angle;
    world.tick++;
    integrate(world, index);
    scoreAndObserve(world, index);
}

fn integrate(world: ptr<function, World>, index: u32) {
    var force = vec2f(0.);
    var torque = 0.;
    for (var i = 0u; i < JET_COUNT; i++) {
        if (world.brokenJets & (1u << i)) != 0u { continue; }
        let applied = JET_FORCES[i] * clamp(pilots[index].input[MOTION_INPUTS + i], 0., 1.);
        force += applied;
        torque += cross2(CONTACT_POINTS[i % 4u] - world.massOffset, applied);
    }
    let acceleration = rotation(world.angle) * force * (1. / world.mass) + vec2f(0., world.gravity);
    world.velocity += acceleration * DT;
    world.spin += torque / world.inertia * DT;
    moveBetweenWalls(world);
}

fn moveBetweenWalls(world: ptr<function, World>) {
    let reach = FOOT_DISTANCE + length(world.massOffset);
    let travel = (length(world.velocity) + reach * abs(world.spin)) * DT;
    world.touching = 0u;
    if all(abs(world.centerOfMass) + reach + travel < world.halfViewport) {
        coast(world, DT);
        return;
    }
    let substeps = u32(clamp(ceil(travel / MAX_TRAVEL), 1., MAX_SUBSTEPS));
    for (var i = 0u; i < substeps; i++) {
        coast(world, DT / f32(substeps));
        resolveContacts(world);
    }
}

fn coast(world: ptr<function, World>, dt: f32) {
    world.centerOfMass += world.velocity * dt;
    world.angle += world.spin * dt;
}

struct Contact {
    arm: vec2f,
    bounceSpeed: f32,
    normalImpulse: f32,
    frictionImpulse: f32,
}

fn resolveContacts(world: ptr<function, World>) {
    let orientation = rotation(world.angle);
    for (var i = 0u; i < 4u; i++) {
        resolveWall(world, orientation, WALL_NORMALS[i]);
    }
}

fn resolveWall(world: ptr<function, World>, orientation: mat2x2f, normal: vec2f) {
    let wallDistance = dot(world.centerOfMass, normal) + abs(dot(world.halfViewport, normal));
    var depth = 0.;
    var count = 0u;
    var contacts: array<Contact, 5>;
    for (var i = 0u; i < 5u; i++) {
        let arm = orientation * (CONTACT_POINTS[i] - world.massOffset);
        let distance = wallDistance + dot(arm, normal);
        if distance > TOLERANCE { continue; }
        depth = max(depth, -distance);
        let speed = dot(velocityAt(world, arm), normal);
        let bounceSpeed = select(0., -RESTITUTION * speed, speed < -MIN_BOUNCE_SPEED);
        contacts[count] = Contact(arm, bounceSpeed, 0., 0.);
        count++;
    }
    if count == 0u { return; }
    world.touching = 1u;
    world.centerOfMass += normal * min(MAX_TRAVEL, depth);
    for (var i = 0u; i < SOLVER_PASSES; i++) {
        for (var j = 0u; j < count; j++) {
            solveContact(world, &contacts[j], normal);
        }
    }
}

fn solveContact(world: ptr<function, World>, contact: ptr<function, Contact>, normal: vec2f) {
    let missingSpeed = contact.bounceSpeed - dot(velocityAt(world, contact.arm), normal);
    let normalChange = missingSpeed * effectiveMass(world, contact.arm, normal);
    let normalImpulse = max(0., contact.normalImpulse + normalChange);
    applyImpulse(world, contact.arm, normal * (normalImpulse - contact.normalImpulse));
    contact.normalImpulse = normalImpulse;

    let tangent = perpendicular(normal);
    let slip = dot(velocityAt(world, contact.arm), tangent);
    let frictionChange = slip * effectiveMass(world, contact.arm, tangent);
    let limit = FRICTION * normalImpulse;
    let frictionImpulse = clamp(contact.frictionImpulse - frictionChange, -limit, limit);
    applyImpulse(world, contact.arm, tangent * (frictionImpulse - contact.frictionImpulse));
    contact.frictionImpulse = frictionImpulse;
}

fn effectiveMass(world: ptr<function, World>, arm: vec2f, axis: vec2f) -> f32 {
    let lever = cross2(arm, axis);
    return 1. / (1. / world.mass + lever * lever / world.inertia);
}

fn velocityAt(world: ptr<function, World>, arm: vec2f) -> vec2f {
    return world.velocity + perpendicular(arm) * world.spin;
}

fn applyImpulse(world: ptr<function, World>, arm: vec2f, impulse: vec2f) {
    world.velocity += impulse * (1. / world.mass);
    // Adding and subtracting the center rounds the arm like the Rust version.
    world.spin += cross2((world.centerOfMass + arm) - world.centerOfMass, impulse) / world.inertia;
}

fn scoreAndObserve(world: ptr<function, World>, index: u32) {
    let offset = rotation(world.angle) * world.massOffset;
    let position = world.centerOfMass - offset;
    let velocity = world.velocity - perpendicular(offset) * world.spin;
    score(world, position, velocity);
    observe(world, index, position, velocity);
}

fn score(world: ptr<function, World>, position: vec2f, velocity: vec2f) {
    let turn = abs(world.angle) % TAU;
    let atRest = length(position) * BUTTON_WIDTH_PX <= 1.
        && length(velocity) * BUTTON_WIDTH_PX <= 2.
        && degrees(min(turn, TAU - turn)) <= 1.
        && degrees(abs(world.spin)) <= 2.
        && world.touching == 0u;
    world.holdTicks = select(0u, world.holdTicks + 1u, atRest && world.atRest != 0u);
    world.atRest = u32(atRest);
    if world.holdTicks == HOLD_TICKS && world.settled == 0u && world.tick <= DEADLINE_TICKS {
        world.settled = world.tick;
    }
}

fn observe(world: ptr<function, World>, index: u32, position: vec2f, velocity: vec2f) {
    let scaledError = -asinh(position / 0.02);
    let scaledVelocity = asinh(velocity / 0.25);
    pilots[index].input[0] = scaledError.x;
    pilots[index].input[1] = scaledError.y;
    pilots[index].input[2] = scaledVelocity.x;
    pilots[index].input[3] = scaledVelocity.y;
    pilots[index].input[4] = sin(world.angle);
    pilots[index].input[5] = cos(world.angle);
    pilots[index].input[6] = asinh(world.spin * 0.5);
}

fn position(world: World) -> vec2f {
    return world.centerOfMass - rotation(world.angle) * world.massOffset;
}

fn rotation(angle: f32) -> mat2x2f {
    let axis = vec2f(cos(angle), sin(angle));
    return mat2x2f(axis, perpendicular(axis));
}

fn perpendicular(v: vec2f) -> vec2f {
    return vec2f(-v.y, v.x);
}

fn cross2(a: vec2f, b: vec2f) -> f32 {
    return a.x * b.y - a.y * b.x;
}
