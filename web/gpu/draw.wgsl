struct Display {
    fraction: f32,
    tiled: f32,
}
@group(0) @binding(0) var<storage, read> copies: array<World>;
@group(0) @binding(1) var<uniform> display: Display;
@group(0) @binding(2) var image: texture_2d<f32>;
@group(0) @binding(3) var bilinear: sampler;

struct Vertex {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) tint: vec3f,
}

@vertex
fn vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) instance: u32) -> Vertex {
    let world = copies[instance];
    let uv = vec2f(f32(i & 1u), f32(i >> 1u));
    let corner = (uv - 0.5) * vec2f(1., -1./3.);
    let alpha = select(display.fraction, 1., world.contact != 0u);
    let p = mix(world.lastPosition, position(world), alpha);
    let angle = mix(world.lastAngle, world.angle, alpha);
    var clip = (p + rotation(angle) * corner) / world.extent;
    var tint = vec3f(0.);
    if display.tiled != 0. {
        let tile = vec2f(f32(instance % 16u), f32(instance / 16u));
        clip = clip / 16. + (tile - 7.5) * vec2f(0.125, -0.125);
        if world.settled > 0u {
            tint = vec3f(0.01, 0.44, 0.28);
        } else if world.tick >= 1200u {
            tint = vec3f(0.85, 0.15, 0.05);
        }
    }
    return Vertex(vec4f(clip, 0., 1.), uv, tint);
}

@fragment
fn fragment(v: Vertex) -> @location(0) vec4f {
    let ink = textureSample(image, bilinear, v.uv);
    return vec4f(mix(v.tint * ink.a, vec3f(ink.a), ink.r), ink.a);
}
