const TILES_PER_SIDE = 16u;
const SETTLED_COLOR = vec3f(0.01, 0.44, 0.28);
const MISSED_COLOR = vec3f(0.85, 0.15, 0.05);

struct Display {
    alpha: f32,
    tiled: f32,
}
@group(0) @binding(0) var<storage, read> copies: array<World>;
@group(0) @binding(1) var<uniform> display: Display;
@group(0) @binding(2) var sprite: texture_2d<f32>;
@group(0) @binding(3) var bilinear: sampler;

struct Vertex {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) background: vec3f,
}

@vertex
fn vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) instance: u32) -> Vertex {
    let world = copies[instance];
    let uv = vec2f(f32(i & 1u), f32(i >> 1u));
    let corner = (uv - 0.5) * vec2f(1., -1./3.);
    let alpha = select(display.alpha, 1., world.touching != 0u);
    let shownPosition = mix(world.lastPosition, position(world), alpha);
    let shownAngle = mix(world.lastAngle, world.angle, alpha);
    var clip = (shownPosition + rotation(shownAngle) * corner) / world.halfViewport;
    var background = vec3f(0.);
    if display.tiled != 0. {
        let tile = vec2f(f32(instance % TILES_PER_SIDE), f32(instance / TILES_PER_SIDE));
        let tileCenter = (tile - 7.5) * vec2f(0.125, -0.125);
        clip = clip / f32(TILES_PER_SIDE) + tileCenter;
        if world.settled > 0u {
            background = SETTLED_COLOR;
        } else if world.tick >= DEADLINE_TICKS {
            background = MISSED_COLOR;
        }
    }
    return Vertex(vec4f(clip, 0., 1.), uv, background);
}

@fragment
fn fragment(input: Vertex) -> @location(0) vec4f {
    let texel = textureSample(sprite, bilinear, input.uv);
    let whiteText = vec3f(texel.a);
    return vec4f(mix(input.background * texel.a, whiteText, texel.r), texel.a);
}
