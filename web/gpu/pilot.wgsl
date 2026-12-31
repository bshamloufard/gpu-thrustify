const MOTION_INPUTS = 7u;
const JET_COUNT = 8u;
const INPUTS = MOTION_INPUTS + JET_COUNT;
const MEMORY_CELLS = 32u;

// Offsets in the exported model.
const INPUT_WEIGHTS = 1u;
const MEMORY_WEIGHTS = 1441u;
const INPUT_BIAS = 4513u;
const MEMORY_BIAS = 4609u;
const READOUT_WEIGHTS = 4705u;
const READOUT_BIAS = 4961u;

struct Pilot {
    input: array<f32, INPUTS>,
    memory: array<f32, MEMORY_CELLS>,
}
@group(0) @binding(0) var<storage, read_write> pilots: array<Pilot>;
@group(0) @binding(1) var<storage, read> weights: array<f32>;

var<workgroup> nextMemory: array<f32, MEMORY_CELLS>;

@compute @workgroup_size(32)
fn decide(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
    var fromInput = gateWeights(INPUT_BIAS + i, 1u);
    for (var j = 0u; j < INPUTS; j++) {
        let weight = gateWeights(INPUT_WEIGHTS + INPUTS * i + j, INPUTS);
        fromInput += weight * pilots[id.x].input[j];
    }
    var fromMemory = gateWeights(MEMORY_BIAS + i, 1u);
    for (var j = 0u; j < MEMORY_CELLS; j++) {
        let weight = gateWeights(MEMORY_WEIGHTS + MEMORY_CELLS * i + j, MEMORY_CELLS);
        fromMemory += weight * pilots[id.x].memory[j];
    }
    let gates = 1. / (1. + exp(-clamp(fromInput.xy + fromMemory.xy, vec2f(-50.), vec2f(50.))));
    let reset = gates.x;
    let update = gates.y;
    let candidate = tanh(fromInput.z + reset * fromMemory.z);
    nextMemory[i] = mix(candidate, pilots[id.x].memory[i], update);
    storageBarrier();
    workgroupBarrier();

    pilots[id.x].memory[i] = nextMemory[i];
    if i < JET_COUNT {
        var readout = weights[READOUT_BIAS + i];
        for (var j = 0u; j < MEMORY_CELLS; j++) {
            readout += weights[READOUT_WEIGHTS + MEMORY_CELLS * i + j] * nextMemory[j];
        }
        pilots[id.x].input[MOTION_INPUTS + i] = 0.5 * (1. + tanh(readout));
    }
}

// PyTorch stores the reset gate, the update gate and the candidate one after the other.
fn gateWeights(offset: u32, columns: u32) -> vec3f {
    let size = columns * MEMORY_CELLS;
    return vec3f(weights[offset], weights[offset + size], weights[offset + 2u * size]);
}
