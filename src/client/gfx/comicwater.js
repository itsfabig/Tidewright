// =====================================================================
// GEMALTES MEER UND GEMALTER HIMMEL (Comic-Stil). Die Zweige hängen in den
// Shadern von water.js, Uniforms und Wellenform sind dieselben. Statt
// Spiegelglanz gibt es Farbflächen mit klaren Rändern und gezeichnete
// Wellenstriche. Das spart Texturzugriffe gegenüber dem klassischen Wasser.
// =====================================================================

export const COMIC_WATER = /* glsl */`
  uniform sampler2D uStrokes;
  // Kante bei e, höchstens so weich wie ein Bildpunkt (oder k)
  float cut(float e, float x, float k) { float w = max(fwidth(x), k); return smoothstep(e - w, e + w, x); }
  void main() {
    vec2 p = vWorld.xz;
    vec3 toCam = cameraPosition - vWorld;
    float dist = length(toCam);
    vec3 V = toCam / dist;
    vec2 side = vec2(-SEA.y, SEA.x);
    vec2 w = vec2(dot(p, SEA), dot(p, side));
    vec4 a = texture2D(uWaves, vec2(w.x / 260.0 - uTime * 0.026, w.y / 420.0));
    float broad = texture2D(uWaves, vec2(w.x / 420.0 - uTime * 0.016, w.y / 680.0), 3.5).a;     // unscharf: große, ruhige Farbflächen
    vec2 bend = a.xy - 0.5;
    float patches = texture2D(uNoise, p / 1700.0).r;
    float n2 = texture2D(uNoise, p / 210.0).r;
    float coast = texture2D(uCoast, p / uMap).r;
    float c = coast + ((n2 - 0.5) * 38.0 + bend.x * 16.0) * smoothstep(4.0, 60.0, coast);

    // Offene See: drei Blautöne, Wellenrücken heller als Täler
    float near = 1.0 - smoothstep(500.0, 2200.0, dist);
    float tone = (broad - 0.5) * 1.3 + vSwell.x * 0.24 + (patches - 0.5) * 0.35;
    vec3 col = mix(vec3(0.007, 0.128, 0.345), vec3(0.008, 0.160, 0.400), cut(-0.06, tone, 0.03));
    col = mix(col, vec3(0.010, 0.205, 0.455), cut(0.20, tone, 0.03));
    // Zum Ufer hin: Türkis in Stufen
    col = mix(vec3(0.012, 0.300, 0.500), col, cut(205.0, c, 3.0));
    col = mix(vec3(0.022, 0.500, 0.560), col, cut(105.0, c, 2.5));
    col = mix(vec3(0.120, 0.720, 0.600), col, cut(44.0, c, 2.0));
    col = mix(vec3(0.620, 0.800, 0.560), col, cut(9.0, c, 1.5));
    col = mix(col, vec3(0.045, 0.085, 0.150) * (1.0 + 0.5 * cut(0.1, tone, 0.05)), uStorm * 0.85);

    float shade = getShadowMask();
    float cloud = cloudShade(p, uTime);

    // Spiegelung nur angedeutet, zum Horizont hin heller
    float fres = pow(1.0 - max(V.y, 0.0), 5.0);
    vec3 sky = mix(uHorizon, uZenith, 0.35);
    float k = fres * 0.5;
  #ifdef REFLECT
    vec2 ruv = vRefl.xy / vRefl.w + vSwell.yz * 0.10 + (SEA * bend.x + side * bend.y) * 0.02;
    vec4 rt = texture2D(uReflTex, clamp(ruv, 0.002, 0.998));
    float rk = rt.a * uReflect;
    sky = mix(sky, rt.rgb, rk);
    k = mix(k, 0.22, rk);
  #endif
    col = mix(col, sky, k);

    // Gezeichnete Wellen: helle Striche längs der Kämme, die immer wieder abreißen
    vec2 ink = texture2D(uStrokes, vec2(w.x / 300.0 - uTime * 0.018, w.y / 300.0) + bend * 0.022).rg;
    float gap = texture2D(uNoise, p / 330.0 - SEA * uTime * 0.012).g;
    float line = cut(0.42, ink.r, 0.12) * cut(0.44, gap, 0.10);
    col = mix(col, mix(vec3(0.16, 0.56, 0.78), vec3(0.30, 0.42, 0.55), uStorm), line * 0.8);
    // Schaumkronen: kleine weiße Bögen auf den höchsten Wellen
    float crest = cut(0.42, ink.g, 0.12) * cut(0.60 - 0.16 * uStorm, gap + vSwell.x * 0.05, 0.05) * near;

    // Sonnenfunken
    vec3 R = reflect(-V, normalize(vec3(-(SEA * bend.x + side * bend.y) * 0.5 - vSwell.yz, 1.0).xzy));
    float spark = pow(max(dot(R, uSun), 0.0), 26.0) * texture2D(uNoise, p / 38.0 + uTime * 0.012).b;
    col = mix(col, vec3(1.0, 0.97, 0.80), cut(0.55, spark, 0.05) * (1.0 - uStorm) * shade);

    // Brandung: weißer Saum und Linien, die auf den Strand zulaufen
    float ph = fract(coast / 24.0 + uTime * 0.13 + n2 * 1.3);
    float surf = cut(0.80, ph, 0.05) * (1.0 - cut(0.97, ph, 0.02)) * (1.0 - cut(46.0, coast + gap * 26.0, 1.5));
    float edge = 1.0 - cut(5.5 + 2.5 * sin(uTime * 0.9 + n2 * 9.0), coast, 0.8);
    float foam = clamp(max(max(surf * 0.85, edge), crest), 0.0, 1.0) * step(-30.0, coast);
    col = mix(col, vec3(0.93, 0.98, 1.0) * (1.0 - 0.35 * uStorm), foam);

    // Schatten fallen blauviolett aufs Wasser
    col *= mix(vec3(0.42, 0.46, 0.68), vec3(1.0), shade) * mix(vec3(0.72, 0.76, 0.92), vec3(1.0), cloud);

    gl_FragColor = vec4(col, smoothstep(-3.0, 13.0, coast) * 0.45 + 0.55);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

export const COMIC_SKY = /* glsl */`
  uniform sampler2D uClouds;
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    // Verlauf in weichen Pinselbahnen
    float g = pow(h, 0.62) * 9.0 + (texture2D(uNoise, d.xz * 0.35).r - 0.5) * 0.9;
    g = (floor(g) + smoothstep(0.25, 0.75, fract(g))) / 9.0;
    vec3 col = mix(uHorizon, uZenith, clamp(g * 1.25, 0.0, 1.0));
    // Sonne: Scheibe mit zwei Höfen
    float s = dot(d, uSun);
    col = mix(col, vec3(1.0, 0.93, 0.70), (smoothstep(0.955, 0.960, s) * 0.22 + smoothstep(0.982, 0.985, s) * 0.3) * (1.0 - uStorm));
    col = mix(col, vec3(1.0, 0.98, 0.85), smoothstep(0.9945, 0.9952, s) * (1.0 - uStorm));
    // Zwei Runden der Kachel um den Horizont, 45 Grad hoch
    vec2 uv = vec2(atan(d.z, d.x) / 3.14159265 + uTime * 0.0006, asin(h) / 0.7854);
    vec4 cl = texture2D(uClouds, uv) * step(uv.y, 0.99);
    vec3 cc = mix(cl.rgb * 1.12, mix(uHorizon, uZenith, 0.25) * (0.35 + 0.75 * cl.g), min(1.0, uStorm * 1.3));
    col = mix(col, cc, smoothstep(0.3, 0.7, cl.a));
    // Sturm: geschlossene Decke aus dunklen Schichten
    float roof = texture2D(uNoise, d.xz / (h + 0.25) * 0.22 - SEA * uTime * 0.002).r;
    col = mix(col, uZenith * (1.05 + 0.5 * smoothstep(0.48, 0.52, roof)), uStorm * smoothstep(0.10, 0.30, h + (roof - 0.5) * 0.25) * 0.85);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
