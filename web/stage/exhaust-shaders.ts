export const MAX_PUFFS = 4;

// Lengths are px of the flight with y pointing up, speeds are px/s.
const shared = `#version 300 es
precision highp float;
precision highp sampler2D;
const int MAX_FLAMES = 16, MAX_CRAFTS = 2, MAX_PUFFS = ${MAX_PUFFS};
const vec2 HALF_HULL = vec2(72., 24.);

in vec2 uv;
out vec4 result;

uniform float dt, wallY;
uniform vec2 airSize, bottomLeft, topRight;
uniform int flameCount, craftCount, puffCount;
uniform vec4 flameRay[MAX_FLAMES], flameState[MAX_FLAMES];
uniform vec4 craftPose[MAX_CRAFTS];
uniform vec3 craftMotion[MAX_CRAFTS];
uniform vec3 puffCircle[MAX_PUFFS];
uniform vec2 puffStrength[MAX_PUFFS];

struct Flame { vec2 position, direction, velocity; float thrust, broken; };
struct Craft { vec2 position, axis, velocity; float spin; };
struct Puff { vec2 position; float radius, amount, speed; };
struct Neighbors { vec4 right, left, above, below; };

Flame flameAt(int i) {
  return Flame(flameRay[i].xy, flameRay[i].zw, flameState[i].xy, flameState[i].z, flameState[i].w);
}

Craft craftAt(int i) {
  return Craft(craftPose[i].xy, craftPose[i].zw, craftMotion[i].xy, craftMotion[i].z);
}

Puff puffAt(int i) {
  return Puff(puffCircle[i].xy, puffCircle[i].z, puffStrength[i].x, puffStrength[i].y);
}

vec2 turnLeft(vec2 direction) { return vec2(-direction.y, direction.x); }
vec2 texelSize(sampler2D field) { return 1. / vec2(textureSize(field, 0)); }
float gaussian(vec2 offset, float spread) { return exp(-dot(offset, offset) / spread); }
bool wallBetween(vec2 from, vec2 to) { return (from.y - wallY) * (to.y - wallY) < 0.; }

vec2 toLocal(vec2 position, vec2 origin, vec2 axis) {
  vec2 offset = position - origin;
  return vec2(dot(offset, axis), dot(offset, turnLeft(axis)));
}

Neighbors neighbors(sampler2D field) {
  vec2 texel = texelSize(field);
  return Neighbors(
    texture(field, uv + vec2(texel.x, 0.)),
    texture(field, uv - vec2(texel.x, 0.)),
    texture(field, uv + vec2(0., texel.y)),
    texture(field, uv - vec2(0., texel.y))
  );
}

vec2 enforceBoundaries(vec2 velocity, vec2 position, sampler2D flow) {
  for (int i = 0; i < craftCount; i++) {
    Craft craft = craftAt(i);
    vec2 beyondHull = abs(toLocal(position, craft.position, craft.axis)) - HALF_HULL;
    if (max(beyondHull.x, beyondHull.y) < 0.)
      velocity = craft.velocity + craft.spin * turnLeft(position - craft.position);
  }
  float cell = airSize.x * texelSize(flow).x;
  if (position.x < bottomLeft.x + cell || position.x > topRight.x - cell) velocity.x = 0.;
  if (position.y < bottomLeft.y + cell || position.y > topRight.y - cell) velocity.y = 0.;
  if (abs(position.y - wallY) < cell) velocity.y = 0.;
  return velocity;
}
`;

export const carryFlow = `${shared}
uniform sampler2D flow;

void main() {
  vec2 origin = uv - dt * texture(flow, uv).xy / airSize;
  result = texture(flow, origin) * exp(-1.1 * dt);
}`;

export const measureCurl = `${shared}
uniform sampler2D flow;

void main() {
  Neighbors near = neighbors(flow);
  float curl = near.right.y - near.left.y - (near.above.x - near.below.x);
  result = vec4(curl, 0., 0., 1.);
}`;

export const applyForces = `${shared}
uniform sampler2D flow, curl, heatAndSmoke;
uniform float rise;
uniform vec2 ballPosition, ballVelocity, handPosition, handVelocity;

/** Puts back the small eddies that a coarse grid smooths away. */
vec2 eddyForce() {
  Neighbors near = neighbors(curl);
  vec2 slope = vec2(
    abs(near.right.x) - abs(near.left.x),
    abs(near.above.x) - abs(near.below.x)
  );
  slope /= length(slope) + 1e-3;
  return vec2(slope.y, -slope.x) * texture(curl, uv).x * 13.;
}

vec2 pushByFlame(vec2 velocity, vec2 position, Flame flame) {
  if (wallBetween(position, flame.position)) return velocity;
  vec2 local = toLocal(position, flame.position, flame.direction);
  float reach = 16. + 70. * flame.thrust;
  float inside = smoothstep(reach, reach * .4, local.x) * step(-6., local.x)
    * exp(-local.y * local.y / 150.);
  vec2 jet = flame.direction * (260. + 1050. * flame.thrust) * mix(1., .25, flame.broken);
  return mix(velocity, jet + flame.velocity * .35, inside * min(1., flame.thrust * 2.2));
}

vec2 pushByPuff(vec2 velocity, vec2 position, Puff puff) {
  vec2 offset = position - puff.position;
  float inside = gaussian(offset, puff.radius * puff.radius);
  return velocity + offset / max(length(offset), 6.) * puff.speed * inside;
}

void main() {
  vec2 position = uv * airSize;
  vec2 velocity = texture(flow, uv).xy;
  vec4 gas = texture(heatAndSmoke, uv);
  velocity += eddyForce() * dt;
  velocity.y += rise * (620. * gas.r + 60. * gas.g) * dt;
  for (int i = 0; i < flameCount; i++) velocity = pushByFlame(velocity, position, flameAt(i));
  for (int i = 0; i < puffCount; i++) velocity = pushByPuff(velocity, position, puffAt(i));
  if (ballVelocity != vec2(0.))
    velocity = mix(velocity, ballVelocity, gaussian(position - ballPosition, 260.));
  velocity += handVelocity * gaussian(position - handPosition, 2600.);
  result = vec4(enforceBoundaries(velocity, position, flow), 0., 1.);
}`;

export const measureDivergence = `${shared}
uniform sampler2D flow;

void main() {
  Neighbors near = neighbors(flow);
  float divergence = .5 * (near.right.x - near.left.x + (near.above.y - near.below.y));
  result = vec4(divergence, 0., 0., 1.);
}`;

export const relaxPressure = `${shared}
uniform sampler2D pressure, divergence;

void main() {
  Neighbors near = neighbors(pressure);
  float sum = near.right.x + near.left.x + near.above.x + near.below.x;
  result = vec4(.25 * (sum - texture(divergence, uv).x), 0., 0., 1.);
}`;

export const subtractPressure = `${shared}
uniform sampler2D flow, pressure;

void main() {
  Neighbors near = neighbors(pressure);
  vec2 slope = vec2(near.right.x - near.left.x, near.above.x - near.below.x);
  vec2 velocity = texture(flow, uv).xy - .5 * slope;
  result = vec4(enforceBoundaries(velocity, uv * airSize, flow), 0., 1.);
}`;

export const carryHeatAndSmoke = `${shared}
uniform sampler2D flow, heatAndSmoke;

void main() {
  vec2 position = uv * airSize;
  vec2 origin = uv - dt * texture(flow, uv).xy / airSize;
  vec4 gas = texture(heatAndSmoke, origin);
  float cooled = gas.r * (1. - exp(-5.5 * dt));
  float heat = gas.r - cooled;
  float smoke = gas.g * exp(-1.25 * dt) + .34 * cooled;

  for (int i = 0; i < flameCount; i++) {
    if (wallBetween(position, flameRay[i].xy)) continue;
    Flame flame = flameAt(i);
    vec2 local = toLocal(position, flame.position, flame.direction);
    float reach = 14. + 84. * flame.thrust;
    float inside = smoothstep(reach, reach * .5, local.x) * smoothstep(-2., reach * .4, local.x)
      * exp(-local.y * local.y / (40. + 90. * flame.thrust));
    heat += (1. - flame.broken) * inside * flame.thrust * 11. * dt;
    smoke += flame.broken * inside * flame.thrust * 7. * dt;
  }
  for (int i = 0; i < puffCount; i++) {
    Puff puff = puffAt(i);
    smoke += puff.amount * gaussian(position - puff.position, puff.radius * puff.radius * .5);
  }
  result = vec4(heat, smoke, 0., 0.);
}`;

export const colorCells = `${shared}
uniform sampler2D heatAndSmoke;
uniform float time, cellSize;
uniform vec3 inkColor, heatColor, hotColor, lightColor;

/** An overpressured jet swells past its nozzle and carries standing shocks. */
float flameHeat(vec2 local, float thrust, float seed) {
  float flutter = .06 * sin(time * 61. + seed * 5.) + .05 * sin(time * 97. + seed * 11.);
  float reach = (14. + 104. * thrust * sqrt(thrust)) * (1. + flutter);
  float progress = local.x / reach;
  if (progress < -.12 || progress > 1.) return 0.;
  float width = 3.6 + 4.2 * thrust
    + 7. * thrust * sin(3.14 * min(1., max(progress, 0.) * 1.5)) * (1. - progress);
  float shocks = 1.
    + .55 * cos(6.283 * local.x / (13. + 17. * thrust)) * exp(-2.2 * progress) * thrust;
  float core = exp(-local.y * local.y / (width * width));
  return core * shocks * (1. - smoothstep(.18, 1., progress)) * (.7 + 1.7 * thrust)
    * smoothstep(0., .12, thrust);
}

float bayerThreshold(ivec2 cell) {
  int rank = 0;
  for (int bit = 0; bit < 3; bit++) {
    int x = (cell.x >> bit) & 1, y = (cell.y >> bit) & 1;
    rank = rank * 4 + ((x ^ y) * 2 + y);
  }
  return (float(rank) + .5) / 64.;
}

void main() {
  vec2 position = gl_FragCoord.xy * cellSize;
  vec4 gas = max(texture(heatAndSmoke, uv), 0.);
  float heat = gas.r, smoke = gas.g, glow = 0.;
  for (int i = 0; i < flameCount; i++) {
    if (wallBetween(position, flameRay[i].xy)) continue;
    Flame flame = flameAt(i);
    float thrust = flame.thrust * (1. - flame.broken);
    heat += flameHeat(toLocal(position, flame.position, flame.direction), thrust, float(i));
    vec2 offset = position - flame.position - flame.direction * 40. * thrust;
    glow += thrust * gaussian(offset, 7000.);
  }

  ivec2 cell = ivec2(gl_FragCoord.xy);
  float threshold = bayerThreshold(cell.yx + 3);
  vec3 color = heatColor;
  if (heat > .62 + .6 * threshold) color = hotColor;
  if (heat > 1.35 + .7 * threshold) color = lightColor;

  float fireDensity = 1.9 * heat, smokeDensity = .62 * smoke;
  float coverage = 1. - exp(-fireDensity - smokeDensity);
  // Colors are never mixed. Where smoke meets fire, a thin seam is dithered.
  if (smokeDensity * (.86 + .28 * bayerThreshold(cell)) > fireDensity) {
    color = inkColor;
    coverage = .36 * (1. - exp(-2.2 * smokeDensity));
  }
  float glowCoverage = .2 * (1. - exp(-1.3 * glow));
  if (glowCoverage > coverage) {
    color = lightColor;
    coverage = glowCoverage;
  }
  float side = sqrt(coverage) * smoothstep(.004, .03, coverage);
  result = vec4(color, side);
}`;

/** Each pixel gets the share of it that the square of its cell covers. */
export const printCells = `${shared}
uniform sampler2D cells;
uniform float cellPixels;

void main() {
  vec4 cell = texelFetch(cells, ivec2(gl_FragCoord.xy / cellPixels), 0);
  float side = cell.a * cellPixels;
  vec2 offCenter = abs(mod(gl_FragCoord.xy, cellPixels) - .5 * cellPixels);
  vec2 covered = clamp(.5 * side + .5 - offCenter, 0., min(side, 1.));
  float ink = covered.x * covered.y;
  result = vec4(cell.rgb * ink, ink);
}`;
