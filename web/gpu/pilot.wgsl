// Only the observation history and recurrent state are bound on this pass.
struct Pilot {
    input: array<f32, 15>,
    memory: array<f32, 32>,
}
@group(0) @binding(0) var<storage, read_write> pilots: array<Pilot>;
@group(0) @binding(1) var<storage, read> weights: array<f32>;

// Word offsets in the frozen PyTorch export, including the cadence header.
const INPUT_WEIGHTS = 1u;
const HIDDEN_WEIGHTS = 1441u;
const INPUT_BIAS = 4513u;
const HIDDEN_BIAS = 4609u;
const OUTPUT_WEIGHTS = 4705u;
const OUTPUT_BIAS = 4961u;

var<workgroup> next: array<f32, 32>;

fn gates(offset: u32, stride: u32) -> vec3f {
    return vec3f(weights[offset], weights[offset + stride], weights[offset + 2u * stride]);
}

@compute @workgroup_size(32)
fn decide(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
    // PyTorch order r,z,n. Only the recurrent candidate bias is reset-gated.
    var x = gates(INPUT_BIAS + i, 32u);
    var h = gates(HIDDEN_BIAS + i, 32u);
    for (var j = 0u; j < 15u; j++) {
        x += gates(INPUT_WEIGHTS + 15u * i + j, 480u) * pilots[id.x].input[j];
    }
    for (var j = 0u; j < 32u; j++) {
        h += gates(HIDDEN_WEIGHTS + 32u * i + j, 1024u) * pilots[id.x].memory[j];
    }
    let rz = 1. / (1. + exp(-clamp(x.xy + h.xy, vec2f(-50.), vec2f(50.))));
    let candidate = tanh(x.z + rz.x * h.z);
    next[i] = mix(candidate, pilots[id.x].memory[i], rz.y);
    storageBarrier();
    workgroupBarrier();

    pilots[id.x].memory[i] = next[i];
    if i < 8u {
        var logit = weights[OUTPUT_BIAS + i];
        for (var j = 0u; j < 32u; j++) {
            logit += weights[OUTPUT_WEIGHTS + 32u * i + j] * next[j];
        }
        pilots[id.x].input[7u + i] = 0.5 * (1. + tanh(logit));
    }
}
