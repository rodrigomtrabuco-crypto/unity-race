// ===== 03 · sky, lights, wet road =========================================
const SKY_VERT = `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}`;
const SKY_FRAG = `
uniform vec3 uTop, uBottom, uSun, uSunColor;
uniform float uSunPow, uSunStr, uStars, uExp, uTime;
varying vec3 vDir;
float hash(vec3 p){ p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 col = mix(uBottom, uTop, pow(h, uExp));
  float s = max(dot(d, normalize(uSun)), 0.0);
  col += uSunColor * pow(s, uSunPow) * uSunStr;
  col += uSunColor * pow(s, 8.0) * uSunStr * 0.18;
  if (uStars > 0.0) {
    vec3 g = floor(d * 420.0);
    float n = hash(g);
    float tw = 0.65 + 0.35 * sin(uTime * 1.7 + n * 30.0);
    col += vec3(step(0.9982, n)) * uStars * tw * smoothstep(0.02, 0.35, d.y) * 0.85;
  }
  gl_FragColor = vec4(col, 1.0);
}`;

function makeSky() {
  const uniforms = {
    uTop: { value: new THREE.Color(0x1b3b6b) },
    uBottom: { value: new THREE.Color(0xd8e8f6) },
    uSun: { value: new THREE.Vector3(0.4, 0.7, 0.3) },
    uSunColor: { value: new THREE.Color(0xfff2d2) },
    uSunPow: { value: 200 }, uSunStr: { value: 1.0 }, uStars: { value: 0 },
    uExp: { value: 1.1 }, uTime: { value: 0 }
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
    side: THREE.BackSide, depthWrite: false, fog: false
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 20), mat);
  mesh.frustumCulled = false;
  return mesh;
}

// ---- wet asphalt with planar reflection ---------------------------------
const ROAD_VERT = `
uniform mat4 textureMatrix;
varying vec4 vUv;
varying vec3 vWorld;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vUv = textureMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const ROAD_FRAG = `
uniform sampler2D tDiffuse;
uniform sampler2D uNoise;
uniform vec3 uBase, uLine, uFogColor, uCamPos;
uniform float uWet, uTime, uFogD, uRoadHalf;
varying vec4 vUv;
varying vec3 vWorld;

void main(){
  // ---- asphalt grain + puddle map
  vec2 nUv = vWorld.xz * 0.035;
  vec3 n1 = texture2D(uNoise, nUv).rgb;
  vec3 n2 = texture2D(uNoise, nUv * 3.7 + vec2(uTime * 0.01, 0.0)).rgb;
  float grain = n1.r * 0.6 + n2.g * 0.4;

  // ---- planar reflection: distorted by ripples and blurred (wet, not a mirror)
  vec4 uv = vUv;
  uv.xy += (vec2(n1.g, n1.b) - 0.5) * 0.010;
  vec2 blur = vec2(0.0022 + 0.0016 * grain, 0.0009);
  vec3 refl = vec3(0.0);
  vec4 uA = uv; uA.xy += vec2(blur.x, 0.0) * uv.w; refl += texture2DProj(tDiffuse, uA).rgb * 0.25;
  vec4 uB = uv; uB.xy -= vec2(blur.x, 0.0) * uv.w; refl += texture2DProj(tDiffuse, uB).rgb * 0.25;
  vec4 uC = uv; uC.xy += vec2(0.0, blur.y) * uv.w; refl += texture2DProj(tDiffuse, uC).rgb * 0.25;
  vec4 uD = uv; uD.xy -= vec2(0.0, blur.y) * uv.w; refl += texture2DProj(tDiffuse, uD).rgb * 0.25;

  vec3 base = uBase * (0.85 + grain * 1.5);
  vec3 col = base;

  // ---- lane markings (procedural, world space)
  float ax = abs(vWorld.x);
  float dash = step(0.52, fract(vWorld.z * 0.0714));
  float lane = 0.0;
  if (abs(ax - 7.0) < 0.13) lane = dash * 0.9;
  if (ax < 0.13) lane = dash * 0.9;
  if (abs(ax - 13.25) < 0.16) lane = 1.0;
  float wear = 0.55 + 0.45 * n2.r;
  lane *= wear;

  // ---- wet mix: grazing angles reflect more (fresnel)
  vec3 V = normalize(uCamPos - vWorld);
  float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.2);
  float puddle = smoothstep(0.42, 0.86, grain);
  float wet = uWet * (0.08 + 0.60 * fres) * (0.45 + 0.85 * puddle);
  wet = clamp(wet, 0.0, 0.66);
  col = mix(col, refl * 0.78, wet);

  // painted lines stay visible over the reflection
  col = mix(col, uLine * (0.85 + 0.5 * fres) * wear, lane * 0.95);

  // ---- fog (matches FogExp2)
  float d = length(uCamPos - vWorld);
  float f = 1.0 - exp(-uFogD * uFogD * d * d);
  col = mix(col, uFogColor, clamp(f, 0.0, 0.96));

  gl_FragColor = vec4(col, 1.0);
}`;

const RoadShader = {
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uBase: { value: new THREE.Color(0x151a22) },
    uLine: { value: new THREE.Color(0xe8eef6) },
    uFogColor: { value: new THREE.Color(0xb8cee0) },
    uCamPos: { value: new THREE.Vector3() },
    uNoise: { value: null },
    uWet: { value: 0.8 },
    uTime: { value: 0 },
    uFogD: { value: 0.0032 },
    uRoadHalf: { value: ROAD_HALF }
  },
  vertexShader: ROAD_VERT,
  fragmentShader: ROAD_FRAG
};
