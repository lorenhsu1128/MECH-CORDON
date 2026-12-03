// 渲染風格：全域修改 MeshStandardMaterial 的著色器（色階光照、影色、高光、邊緣光、機體金屬、貼圖細節、
// 高度霧、水彩地形）。所有風格寫在同一份著色器裡、以 uniform 切換，所以調參數不用重新編譯；
// 參數全是 0 的「寫實」走原本的物理渲染路徑，畫面與修改前相同。
// 材質分類（機甲／武器／載具＝1、其他＝0）用 WeakMap 記，不寫 userData（GLTFExporter 會把 userData 寫進 GLB）。

import { linColor } from '../color-cm.js';
import { fxStyle } from '../../fx/gpu.js';
import { noteStyleVariant } from '../shader-warm.js';

const CAT = new WeakMap();
// 把 root 底下所有材質標成機體類（金屬只套用在這一類；描線的「地形描線」也以此分辨）
export function tagStyle(root, cat = 1) {
  if (!root) return root;
  root.traverse((o) => {
    const m = o.material;
    if (!m) return;
    for (const x of Array.isArray(m) ? m : [m]) CAT.set(x, cat);
  });
  return root;
}
export const styleCat = (m) => CAT.get(m) || 0;
export const styleTeam = (m) => TEAM.has(m);
export const styleAuth = (m) => !!(m && m.map && AUTH.has(m.map));
export const isSmoothable = (m) => SMOOTHABLE.has(m);
// 一台模型合成一個網格的材質（render/mesh-merge.js 的 slotMerge，docs/perf-full-plan.md 的減少繪製次數第 2 期）：
// 頂點的 mSlot＝原本的第幾個材質，顏色、發光、粗糙度、金屬感、平面著色、透明度、分類、敵人配色、用不用共用的貼圖
// 從每個材質一組的 uniform 讀（stSa～stSd，每個 SLOT_N 個 vec4；每格由原本的材質同步）
export const SLOT_N = 12;
const SLOT = new WeakMap();
export const setSlotMat = (m, u) => SLOT.set(m, u);
// 敵人（MechEntity 的 team 是 enemy）的材質：渲染風格的「敵人配色」只換這些（玩家與友軍保留自己的配色）
const TEAM = new WeakSet();
export function tagTeam(root) {
  if (!root) return root;
  root.traverse((o) => {
    const m = o.material;
    if (!m) return;
    for (const x of Array.isArray(m) ? m : [m]) TEAM.add(x);
  });
  return root;
}
// GLB 等美術畫好的貼圖（記在貼圖物件上，材質複製後仍共用同一張）：「貼圖細節」不把它混成平均色，
// 因為它不是程式產生的磨損細節，而是部件的配色與分件線本身
const AUTH = new WeakSet();
export const markAuthoredTex = (t) => {
  if (t) AUTH.add(t);
};
// 貼花層（貼圖繪製畫在色槽之上的圖層，docs/glb-spec.md）：記在底圖的貼圖物件上（材質複製後仍共用），
// { tex 貼花（預乘 alpha、sRGB 值）, wts 色槽權重（預乘，RGBA＝main／sub／joint／acc） }。
// 色槽顏色記在材質上（tintMaterial 依配色設定；沒有時用材質本身的顏色）
const DECAL = new WeakMap();
const SLOTCOL = new WeakMap();
export const DECAL_SLOTS = ['main', 'sub', 'joint', 'acc'];
export const setDecal = (map, d) => {
  if (map && d) DECAL.set(map, d);
};
export const hasDecal = (m) => !!(m && m.map && DECAL.has(m.map));
export const setDecalColors = (m, cols) => SLOTCOL.set(m, cols);
let BLACK = null;
const blackTex = () => {
  if (!BLACK) {
    BLACK = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    BLACK.needsUpdate = true;
  }
  return BLACK;
};

// 平面著色但有平滑法線的材質（地形）：渲染風格的「場景平滑」打開時改用頂點法線（docs/zzz-style-design.md）
const SMOOTHABLE = new WeakSet();
export const markSmoothable = (m) => m && SMOOTHABLE.add(m);
let envSmooth = false;
const V4 = (x, y, z, w) => ({ value: new THREE.Vector4(x, y, z, w) });
// 全部材質共用同一組 uniform 物件（改 value 就全部生效）
export const SU = {
  stA: V4(0, 2, 0.5, 0.02), // 色階開關、色階數、明暗分界、交界柔和度
  stB: V4(0.5, 0.5, 0.7, 0.4), // 影色（線性，已乘暗面亮度）、環境光混入
  stC: V4(0.35, 0.02, 0.6, 0.25), // 高光大小、高光柔和、高光強度、邊緣光寬度
  stD: V4(1, 1, 1, 0), // 邊緣光顏色、強度
  stE: V4(1, 1, 1, 1), // 機體貼圖細節、地形貼圖細節、面板凹凸、環境反射
  stM: V4(0, 0.9, 0.28, 0.7), // 金屬開關、金屬感、粗糙度、保留陣營色
  stN: V4(1.6, 0, 1, 1), // 金屬反射強度、動畫金屬反光帶、亮面亮度、陰影濃度
  stF: V4(0, 2, 8, 0), // 高度霧濃度、高度、衰減、水彩地形
  stW: V4(0.08, 0, 0, 0), // 水彩筆觸大小
  // 角色／場景分開（docs/zzz-style-design.md）：只有機體類用色階、陰影的冷色混入、敵人配色強度、場景配色強度
  stZ: V4(0, 0, 0, 0),
  stZc: V4(1, 1, 1, 0), // 陰影（間接光）的顏色、場景的暗部抬升
  stZe: V4(1, 1, 1, 1), // 場景配色：一般顏色的飽和度、強調色的飽和度、強調色的門檻、明度壓縮
  stZp: V4(0.9, 0.9, 0.9, 0.3), // 敵人配色：亮部（白殼）的顏色、保留原本色相的比例
  stZn: V4(0.05, 0.06, 0.1, 0), // 敵人配色：暗部（身體）的顏色、發光的加強
  // 水面（fx/water/index.js 每格設定，docs/water-design.md）：水位、焦散開關、濕的岸邊的高度、有水面
  stWa: V4(-1e9, 0, 0, 0),
  stWb: V4(0, 0, 1, 0), // 焦散貼圖的視窗：中心 x、z、邊長、強度
  stWc: V4(0, 0, 0, 0), // 平水面的折射光的水平分量 ÷ 垂直分量（焦散貼圖的座標換算）
  stCau: { value: null }, // 焦散貼圖（fx/water/caustics.js）
  stCauT: { value: null }, // 細的焦散花紋（可拼接，fx/water/caustics.js 的 causTex）
  stWd: V4(0, 0.05, 0, 0), // 焦散花紋：時間、每公尺幾張、強度
  // 特效的點光（火光、閃光，fx/effects.js 的 lightTick 每格設定）：位置（世界座標）＋照亮的距離、顏色×亮度＋衰減。
  // 不用 three.js 的 PointLight：每盞點光會讓風格著色器多展開一次完整的光照，編譯時間加倍（docs/perf-threejs-upgrade.md）
  stFxP: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 1)) },
  stFxC: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 2)) },
  // 鏡頭遮擋的透視洞（2026-11-18 使用者定案；game/camera.js 的 camCut 每格設定）：鏡頭到機體的視線周圍一圈，
  // 比機體腳底高的場景（樓板、牆、建築、地圖物件）挖空，邊緣用網點漸層。機體類（stCat）與地形不挖
  stCut: V4(0, 0, 0, 0), // 機體中心、洞的半徑
  stCutC: V4(0, 0, 0, 0), // 鏡頭的位置、開關
  stCutF: V4(-1e9, 0, 0, 0), // 腳底的高度（低於這個高度不挖：腳下的地板）
};
// 不挖透視洞的材質（地形）
const NOCUT = new WeakSet();
export const markNoCut = (m) => m && NOCUT.add(m);
export const FX_LIGHTS = 4;
// 特效點光的強度倍率（渲染風格的 fxLight；絕區零調低，白色的碎片與地面不會被爆炸的火光照成一片白）
let fxLightK = 1;
// lights：最多 4 個 { position, color, intensity, distance, decay }（PointLight 或同樣欄位的物件）
export function setFxLights(lights) {
  for (let i = 0; i < FX_LIGHTS; i++) {
    const L = lights && lights[i],
      P = SU.stFxP.value[i],
      C = SU.stFxC.value[i];
    if (!L || !(L.intensity > 0) || !(L.distance > 0)) {
      C.set(0, 0, 0, 2);
      continue;
    }
    P.set(L.position.x, L.position.y, L.position.z, L.distance);
    const it = L.intensity * fxLightK;
    C.set(L.color.r * it, L.color.g * it, L.color.b * it, L.decay);
  }
}
export const clearFxLights = () => setFxLights(null);
SU.stCau.value = SU.stCauT.value = (() => {
  const t = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
})();

const lin = linColor;
// k：場景的尺度（遊戲＝core/scale.js 的 DS，機甲庫與模型庫 1）：高度霧與水彩筆觸的公尺數乘上它
export function setStyleUniforms(P, k = 1) {
  const sh = lin(P.shade).multiplyScalar(P.shadeK);
  const rc = lin(P.rimColor);
  SU.stA.value.set(P.toon ? 1 : 0, P.steps, P.thresh, P.soft);
  SU.stB.value.set(sh.r, sh.g, sh.b, P.ambient);
  SU.stC.value.set(P.specSize, P.specSoft, P.spec, P.rimW);
  SU.stD.value.set(rc.r, rc.g, rc.b, P.rim);
  SU.stE.value.set(P.mechDetail, P.envDetail, P.normalK, P.envRefl);
  SU.stM.value.set(P.metal ? 1 : 0, P.metalness, P.roughness, P.metalTint);
  SU.stN.value.set(P.metalRefl, P.toon ? P.metalAnime : 0, P.litK, P.shadowK);
  SU.stF.value.set(P.hfog, P.hfogH * k, P.hfogFall * k, P.water);
  fxStyle(P.fxCel); // 粒子特效的色階（fx/gpu.js）
  SU.stW.value.set(P.waterScale / k, 0, 0, 0);
  const zc = lin(P.shTint),
    zp = lin(P.foeHi),
    zn = lin(P.foeLo);
  SU.stZ.value.set(P.split, P.shTintK, P.foeK, P.envK);
  envSmooth = P.envSmooth > 0.5;
  fxLightK = P.fxLight >= 0 ? P.fxLight : 1;
  SU.stZc.value.set(zc.r, zc.g, zc.b, P.envLift);
  SU.stZe.value.set(P.envSat, P.envAccent, P.envAccTh, P.envComp);
  SU.stZp.value.set(zp.r, zp.g, zp.b, P.foeHue);
  SU.stZn.value.set(zn.r, zn.g, zn.b, P.foeGlow);
}

const PARS = /* glsl */ `
uniform vec4 stA, stB, stC, stD, stE, stM, stN, stF, stW, stWa, stWb, stWc, stWd;
uniform vec4 stZ, stZc, stZe, stZp, stZn;
uniform sampler2D stCau, stCauT;
uniform float stCat, stOpq, stAuth, stFlat, stTeam, stNoCut;
uniform vec4 stFxP[ 4 ], stFxC[ 4 ];
uniform vec4 stCut, stCutC, stCutF;
#ifdef ST_DECAL
uniform sampler2D stDecT, stDecW;
uniform vec3 stSlot[ 4 ];
#endif
varying vec3 vStW;
// 透視洞：視線（鏡頭 → 機體中心）周圍半徑 stCut.w 的圓柱，靠鏡頭的那一段收細；邊緣 25% 用網點漸層
void stCutTest() {
	if ( stCutC.w < 0.01 || stCat > 0.5 || stNoCut > 0.5 || vStW.y < stCutF.x ) return;
	vec3 ab = stCut.xyz - stCutC.xyz;
	float L = length( ab );
	vec3 d = ab / max( L, 1e-3 );
	vec3 q = vStW - stCutC.xyz;
	float t = dot( q, d );
	if ( t <= 0.0 || t > L - stCutF.y ) return;
	float R = stCut.w * stCutC.w * clamp( t / ( 0.35 * L ), 0.25, 1.0 );
	float e = length( q - d * t ) / max( R, 1e-3 );
	if ( e >= 1.0 ) return;
	float n = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
	if ( e < 0.72 || n > ( e - 0.72 ) / 0.28 ) discard;
}
float stSh = 1.0;
vec3 stLit = vec3( 0.0 );
vec3 stSpec = vec3( 0.0 );
float stKey = 0.0;
// 這個材質用不用色階：角色／場景分開（stZ.x）時只有機體類（stCat）用
float stTn() { return stA.x * ( stCat > 0.5 ? 1.0 : 1.0 - stZ.x ); }
float stBand( float x ) {
	float n = stA.y - 1.0;
	float w = max( stA.w, 0.001 );
	float s = 0.0;
	for ( int k = 0; k < 3; k ++ ) {
		if ( float( k ) < n ) {
			float xk = stA.z + float( k ) * ( 1.0 - stA.z ) / n;
			s += smoothstep( xk - w, xk + w, x );
		}
	}
	return s / n;
}
void RE_Direct_Style( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	if ( stTn() < 0.5 ) {
		RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		stSh = 1.0;
		return;
	}
	// three.js r187 的光色多乘了 π（render/three-compat：照 r128 的舊單位補回），色階的光色照 r128 不含 π
	vec3 stLc = directLight.color * RECIPROCAL_PI;
	float ndl = dot( geometryNormal, directLight.direction );
	float w = max( stA.w, 0.001 );
	float sh = mix( 1.0, smoothstep( 0.5 - w, 0.5 + w, stSh ), stN.w );
	float b = min( stBand( ndl * 0.5 + 0.5 ), sh );
	stLit += stLc * mix( stB.rgb, vec3( stN.z ), b );
	vec3 h = normalize( directLight.direction + geometryViewDir );
	float e = mix( 400.0, 6.0, stC.x );
	float sp = pow( saturate( dot( geometryNormal, h ) ), e );
	float sw = max( stC.y, 0.002 );
	stSpec += stLc * smoothstep( 0.5 - sw, 0.5 + sw, sp ) * b * saturate( 1.25 - material.roughness );
	stKey += dot( stLc, vec3( 0.299, 0.587, 0.114 ) );
	stSh = 1.0;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Style
float stHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float stNoise( vec2 p ) {
	vec2 i = floor( p ), f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( stHash( i ), stHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( stHash( i + vec2( 0.0, 1.0 ) ), stHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
`;

const MAP = /* glsl */ `
#ifdef USE_MAP
	vec4 texelColor = texture2D( map, vMapUv );
	float stDet = max( mix( stE.y, stE.x, stCat ), stAuth );
	if ( stDet < 0.999 ) texelColor = mix( texture2D( map, vMapUv, 10.0 ), texelColor, stDet );
	diffuseColor *= texelColor;
	#ifdef ST_DECAL
	vec4 stDc = texture2D( stDecT, vMapUv );
	if ( stDc.a > 0.002 ) {
		vec4 stDw = texture2D( stDecW, vMapUv );
		vec3 stDcol = sRGBTransferEOTF( vec4( stDc.rgb / stDc.a, 1.0 ) ).rgb;
		float stFx = max( 0.0, stDc.a - stDw.r - stDw.g - stDw.b - stDw.a );
		vec3 stTint = ( stSlot[ 0 ] * stDw.r + stSlot[ 1 ] * stDw.g + stSlot[ 2 ] * stDw.b + stSlot[ 3 ] * stDw.a + stFx ) / stDc.a;
		diffuseColor.rgb = mix( diffuseColor.rgb, stDcol * stTint, min( stDc.a, 1.0 ) );
	}
	#endif
#endif
`;

const AFTER_COLOR = /* glsl */ `
if ( stF.w > 0.0 && stCat < 0.5 ) {
	vec2 wp = vStW.xz * stW.x;
	float n1 = stNoise( wp ) * 0.55 + stNoise( wp * 2.7 + 3.1 ) * 0.3 + stNoise( wp * 7.3 + 9.2 ) * 0.15;
	float n2 = stNoise( wp * 0.37 + 17.0 );
	vec3 wc = diffuseColor.rgb * ( 0.78 + 0.44 * n1 );
	wc = mix( wc, wc * vec3( 1.1, 1.0, 0.84 ), smoothstep( 0.35, 0.75, n2 ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, wc, stF.w );
}
`;

const RECOLOR = /* glsl */ `
#if defined( ST_SMOOTH ) && defined( USE_COLOR )
if ( stSm > 0.5 ) diffuseColor.rgb = diffuseColor.rgb / max( vColor.rgb, vec3( 1e-3 ) ) * vStC2;
#endif
// 場景的配色（低、中飽和的顏色降飽和＝高級灰，高飽和的強調色保留；明度壓縮、暗部抬升）
if ( stZ.w > 0.0 && stCat < 0.5 ) {
	vec3 c = diffuseColor.rgb;
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	float mx = max( c.r, max( c.g, c.b ) ), mn = min( c.r, min( c.g, c.b ) );
	float sat = ( mx - mn ) / max( mx, 1e-4 );
	float acc = smoothstep( stZe.z, stZe.z + 0.2, sat );
	vec3 r = mix( vec3( l ) + ( c - vec3( l ) ) * stZe.x, vec3( l ) + ( c - vec3( l ) ) * stZe.y, acc );
	r = max( r, 0.0 );
	r = mix( r, pow( r, vec3( 0.85 ) ) * 0.92, stZe.w );
	r = r * ( 1.0 - stZc.w ) + stZc.w * 0.12 * stZc.rgb;
	diffuseColor.rgb = mix( c, r, stZ.w );
}
// 敵人的配色：亮的部分換成白殼、暗的部分換成深色身體，保留一點原本的色相（不同敵人不同色），高飽和的部分變霓虹色
if ( stZ.z > 0.0 && stTeam > 0.5 ) {
	// 白殼或身體由材質本身的顏色（材質色×頂點色，不含貼圖）決定，貼圖的明暗細節之後再乘回去：
	// 直接看每個像素的話，GLB 灰階貼圖的細節會被推成黑白的斑塊
	vec3 c = diffuse;
	#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	c *= vColor.rgb;
	#endif
	float tf = clamp( dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) / max( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-3 ), 0.25, 1.5 );
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	float mx = max( c.r, max( c.g, c.b ) ), mn = min( c.r, min( c.g, c.b ) );
	float sat = ( mx - mn ) / max( mx, 1e-4 );
	vec3 hue = c / max( mx, 1e-4 );
	float t = smoothstep( 0.22, 0.5, sqrt( l ) );
	vec3 r = mix( stZn.rgb, stZp.rgb, t );
	r *= mix( vec3( 1.0 ), hue, stZp.w * ( 1.0 - 0.6 * t ) );
	float acc = smoothstep( 0.55, 0.8, sat ) * smoothstep( 0.04, 0.12, l );
	r = mix( r, hue * hue * 0.9, acc );
	diffuseColor.rgb = mix( diffuseColor.rgb, r * mix( 1.0, tf, 0.75 ), stZ.z );
}
`;

const AFTER_METAL = /* glsl */ `
float stMk = stM.x * stCat;
if ( stMk > 0.0 ) {
	metalnessFactor = mix( metalnessFactor, stM.y, stMk );
	roughnessFactor = mix( roughnessFactor, stM.z, stMk );
	diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.85 ), min( diffuseColor.rgb * 1.25, vec3( 1.0 ) ), stM.w ), stMk );
}
// 水面：水位以上一小段是濕的岸邊（變暗、反光變強）；水位以下照焦散貼圖加上晃動的光紋
float stCa = 0.0;
if ( stWa.w > 0.5 ) {
	float stDh = vStW.y - stWa.x;
	if ( stDh < 0.0 ) {
		if ( stWa.y > 0.5 ) {
			// 細的花紋（兩層錯開移動、取小的＝網狀）＋模擬的焦散（機體、爆炸攪動的地方）
			vec2 stQ = vStW.xz + stWc.xy * ( stWa.x - vStW.y );
			vec2 stCq = stQ * stWd.y;
			float stC1 = texture2D( stCauT, stCq + stWd.x * vec2( 0.021, 0.013 ) ).r;
			float stC2 = texture2D( stCauT, stCq * 1.31 + vec2( 0.37, 0.19 ) - stWd.x * vec2( 0.017, -0.015 ) ).r;
			stCa = pow( min( stC1, stC2 ) * 2.2, 2.0 ) * stWd.z;
			vec2 stCu = ( stQ - stWb.xy ) / stWb.z + 0.5;
			vec2 stCe = min( stCu, 1.0 - stCu );
			float stIn = smoothstep( 0.0, 0.06, min( stCe.x, stCe.y ) );
			if ( stIn > 0.0 ) stCa += pow( max( 0.0, texture2D( stCau, stCu ).r * 5.0 - 1.15 ), 1.4 ) * stIn * stWb.w;
			stCa *= exp( stDh * 0.05 ) * smoothstep( 0.0, 0.3, - stDh );
		}
		diffuseColor.rgb *= 0.72;
		roughnessFactor *= 0.5;
	} else {
		float stWet = 1.0 - smoothstep( 0.0, stWa.z, stDh );
		diffuseColor.rgb *= 1.0 - 0.32 * stWet;
		roughnessFactor *= 1.0 - 0.55 * stWet;
	}
}
vec3 stAlb = diffuseColor.rgb;
`;

const AFTER_MAPS = /* glsl */ `
#if defined( RE_IndirectSpecular )
	radiance *= stE.w * mix( 1.0, stN.x, stMk );
#endif
#if defined( RE_IndirectDiffuse )
	iblIrradiance *= stE.w;
	// 陰影的冷色：照不到太陽的地方只剩間接光，把它染成冷色（絕區零的藍灰色陰影）
	vec3 stShT = mix( vec3( 1.0 ), stZc.rgb, stZ.y );
	irradiance *= stShT;
	iblIrradiance *= stShT;
#endif
`;

const TOON = /* glsl */ `
if ( stTn() > 0.5 ) {
	vec3 stV = normalize( vViewPosition );
	vec3 stCol = stAlb * stLit;
	#if defined( RE_IndirectDiffuse )
	stCol += stAlb * irradiance * RECIPROCAL_PI * stB.w;
	#endif
	stCol += stSpec * stC.z * mix( vec3( 1.0 ), stAlb, 0.3 );
	float stFr = 1.0 - saturate( dot( normal, stV ) );
	float stRim = smoothstep( 1.0 - stC.w - 0.03, 1.0 - stC.w + 0.03, stFr );
	// 邊緣光是物體的輪廓光：地形（ST_SMOOTH＝地形的材質）不打——遠處的平地被斜看時整片都算「邊緣」，
	// 會變成一大片白（2026-12-03：gundam 在 Lattice-9 的平地上半個畫面過曝）
	#ifndef ST_SMOOTH
	stCol += stRim * stD.rgb * stD.w * stKey * 0.5;
	#endif
	if ( stMk > 0.0 && stN.y > 0.0 ) {
		vec3 stR = inverseTransformDirection( reflect( - stV, normal ), viewMatrix );
		float y = stR.y;
		float line = step( 0.0, y ) - step( 0.07, y );
		float L = y > 0.0 ? ( y > 0.35 ? 1.05 : 0.72 ) : ( y > - 0.35 ? 0.16 : 0.42 );
		vec3 chrome = stAlb * ( L + line * 0.6 ) * stKey * stN.z + stSpec * stC.z;
		stCol = mix( stCol, chrome, stN.y * stMk );
	}
	outgoingLight = stCol + totalEmissiveRadiance;
}
if ( stCa > 0.0 ) outgoingLight += stAlb * stCa * ( stTn() > 0.5 ? step( 0.35, stCa ) * 0.9 : 1.0 );
// 敵人的發光加強：只加強有顏色的發光（燈、核心）；受擊閃光是白色的自發光，不加強（否則白色的碎片很刺眼）
if ( stTeam > 0.5 && stZn.w > 0.0 ) {
	vec3 stE = totalEmissiveRadiance;
	float stEm = max( stE.r, max( stE.g, stE.b ) );
	float stEs = stEm > 1e-4 ? ( stEm - min( stE.r, min( stE.g, stE.b ) ) ) / stEm : 0.0;
	outgoingLight += stE * stZn.w * smoothstep( 0.3, 0.6, stEs );
}
`;

const FOG = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	if ( stF.x > 0.0 ) {
		float stHd = stF.x * exp( - max( vStW.y - stF.y, 0.0 ) / max( stF.z, 0.1 ) );
		float stHf = 1.0 - exp( - stHd * vFogDepth * 0.03 );
		fogFactor = 1.0 - ( 1.0 - fogFactor ) * ( 1.0 - stHf );
	}
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;

const OUTGOING = 'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;';

function rep(src, find, by) {
  if (!src.includes(find)) {
    console.error('style shader: 找不到', find); // three.js 的 chunk 改了（升級時要跟著改）
    return src;
  }
  return src.replace(find, by);
}

let installed = false;
// 修改 MeshStandardMaterial（也涵蓋 MeshPhysicalMaterial）的著色器；只需呼叫一次，越早越好
export function installStyleShader() {
  if (installed) return;
  installed = true;
  const C = THREE.ShaderChunk;
  const begin = C.lights_fragment_begin.replace(
    /directLight\.color \*= (\( directLight\.visible && receiveShadow \) \? get\w+\([^;]*\) : 1\.0);/g,
    'stSh = ( $1 ); directLight.color *= mix( mix( 1.0, stSh, stN.w ), 1.0, stTn() );',
  );
  // 特效的點光：只算漫射（照 three.js r128 非物理單位的點光：衰減＝(1－距離／範圍)^decay，漫射＝N·L×顏色×反照率），
  // 色階風格時照一般光源的色階加進 stLit；沒有高光
  const fxl = `
for ( int i = 0; i < 4; i ++ ) {
	vec4 stFc = stFxC[ i ];
	if ( stFc.r + stFc.g + stFc.b > 0.0 ) {
		vec3 stLv = ( viewMatrix * vec4( stFxP[ i ].xyz, 1.0 ) ).xyz - geometryPosition;
		float stLd = length( stLv );
		float stAt = pow( saturate( 1.0 - stLd / stFxP[ i ].w ), stFc.w );
		if ( stAt > 0.0 ) {
			float stNl = dot( geometryNormal, stLv / max( stLd, 0.001 ) );
			if ( stTn() < 0.5 ) reflectedLight.directDiffuse += saturate( stNl ) * stFc.rgb * stAt * material.diffuseColor;
			else stLit += stFc.rgb * stAt * mix( stB.rgb, vec3( stN.z ), stBand( stNl * 0.5 + 0.5 ) );
		}
	}
}
`;
  const nb0 = C.normal_fragment_begin;
  const NB_AT = nb0.indexOf('#if defined( USE_NORMALMAP_TANGENTSPACE )');
  if (NB_AT < 0) console.error('style shader: normal_fragment_begin 的寫法改了');
  const nbegin =
    NB_AT < 0
      ? nb0
      : nb0.slice(0, NB_AT) +
        'if ( stFlat > 0.5 ) { vec3 stFn = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) ); if ( ! any( isnan( stFn ) ) ) normal = stFn; }\n' +
        nb0.slice(NB_AT);
  // 法線貼圖：行動裝置的顯示卡在導數很小時切線的縮放會變成無限大、法線變 NaN（整個物件黑掉，
  // 2026-11-13 平板的暴風雪地圖），這時改用沒有擾動的法線
  const nmaps =
    C.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * stE.z;') +
    '\nif ( any( isnan( normal ) ) || any( isinf( normal ) ) ) normal = nonPerturbedNormal;\n';
  // 著色器原始碼的修改（onBeforeCompile 用）：結果只看輸入的原始碼與這三個組合，所以快取起來——
  // three.js 每遇到一個新材質都呼叫一次 onBeforeCompile（即使最後共用同一個程式），擊破的碎片、淡出的複本
  // 這類戰鬥中新建的材質每個都重做十幾次字串替換，每次幾百 KB 的配置（2026-12-02 量到 Lattice-9 戰鬥中
  // 15 秒 28 MB）。輸入一律是 ShaderLib 的同一份字串（比對參照，不同時重算）
  const SRC_CACHE = new Map();
  function styleSrc(v0, f0, dec, sm, slot) {
    const key = (dec ? 'd' : '') + (sm ? 's' : '') + (slot ? 'o' : '');
    const c = SRC_CACHE.get(key);
    if (c && c.v0 === v0 && c.f0 === f0) return c;
    let v = v0;
    let f = f0;
    v = 'varying vec3 vStW;\n' + v;
    // 地形的平滑顏色（world.js 的 stCol2）：「場景平滑」時取代每個面的頂點色
    if (sm) {
      v = 'attribute vec3 stCol2;\nattribute vec3 stNrm2;\nvarying vec3 vStC2;\nuniform float stSm;\n' + v;
      v = rep(v, '#include <color_vertex>', '#include <color_vertex>\nvStC2 = stCol2;');
      v = rep(
        v,
        '#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\nif ( stSm > 0.5 ) objectNormal = stNrm2;',
      );
    }
    v = rep(
      v,
      '#include <project_vertex>',
      '#include <project_vertex>\nvec4 stWP = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\nstWP = instanceMatrix * stWP;\n#endif\nvStW = ( modelMatrix * stWP ).xyz;',
    );
    if (dec) f = '#define ST_DECAL\n' + f;
    if (sm) f = '#define ST_SMOOTH\nvarying vec3 vStC2;\nuniform float stSm;\n' + f;
    f = rep(
      f,
      '#include <lights_physical_pars_fragment>',
      '#include <lights_physical_pars_fragment>\n' + PARS,
    );
    f = rep(f, '#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nstCutTest();');
    f = rep(f, '#include <map_fragment>', MAP);
    f = rep(f, '#include <color_fragment>', '#include <color_fragment>\n' + AFTER_COLOR + RECOLOR);
    f = rep(f, '#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + AFTER_METAL);
    // 平面著色（stFlat）：同 three.js 的 FLAT_SHADED，以畫面上的導數算面法線（在算切線空間之前，法線貼圖照面法線擾動）
    f = rep(f, '#include <normal_fragment_begin>', nbegin);
    f = rep(f, '#include <normal_fragment_maps>', nmaps);
    f = rep(f, '#include <lights_fragment_begin>', begin + fxl);
    f = rep(f, '#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + AFTER_MAPS);
    f = rep(f, OUTGOING, OUTGOING + '\n' + TOON);
    f = rep(f, '#include <fog_fragment>', FOG);
    // 不透明材質的 alpha 記分類（1＝環境、0.5＝機體），描線與動態模糊用；透明材質維持原本的 alpha
    f = rep(
      f,
      '#include <dithering_fragment>',
      '#include <dithering_fragment>\nif ( any( isnan( gl_FragColor ) ) || any( isinf( gl_FragColor.rgb ) ) ) gl_FragColor = vec4( diffuseColor.rgb * 0.6, 1.0 );\ngl_FragColor.a = mix( gl_FragColor.a, 1.0 - 0.5 * stCat, stOpq );',
    );
    if (slot) [v, f] = slotSrc(v, f);
    const out = { v0, f0, v, f };
    SRC_CACHE.set(key, out);
    return out;
  }

  const proto = THREE.MeshStandardMaterial.prototype;
  // 平面著色改成每個材質的 uniform（stFlat），不再是編譯時的 FLAT_SHADED：平面與平滑共用同一個程式，
  // 著色器的變體約少一半（每個變體在 Windows 上要編譯 0.2～0.4 秒，docs/perf-threejs-upgrade.md）。
  // three.js 讀到的 flatShading 一律是 false，實際的值記在 _stFlat；畫面和原本的 FLAT_SHADED 相同（以導數算面法線）。
  // 這裡之前就建好的材質（自己的 flatShading 欄位）照舊走 FLAT_SHADED
  Object.defineProperty(proto, 'flatShading', {
    configurable: true,
    get() {
      return false;
    },
    set(v) {
      this._stFlat = !!v;
    },
  });
  const copy0 = proto.copy;
  proto.copy = function (src) {
    copy0.call(this, src);
    this._stFlat = src._stFlat !== undefined ? src._stFlat : !!src.flatShading;
    return this;
  };
  proto.onBeforeCompile = function (shader) {
    const mat = this;
    noteStyleVariant(shader, mat); // 記下任務中第一次出現的變體，下次載入地圖時先編好（render/shader-warm.js）
    Object.assign(shader.uniforms, SU, {
      stCat: {
        get value() {
          return CAT.get(mat) || 0;
        },
      },
      stTeam: {
        get value() {
          return TEAM.has(mat) ? 1 : 0;
        },
      },
      stAuth: {
        get value() {
          return mat.map && AUTH.has(mat.map) ? 1 : 0;
        },
      },
      stFlat: {
        get value() {
          return mat._stFlat && !(envSmooth && SMOOTHABLE.has(mat)) ? 1 : 0;
        },
      },
      stOpq: {
        get value() {
          return mat.transparent ? 0 : 1;
        },
      },
      stNoCut: {
        get value() {
          return NOCUT.has(mat) || SMOOTHABLE.has(mat) ? 1 : 0;
        },
      },
    });
    const dec = hasDecal(mat);
    if (dec) {
      const slotCols = DECAL_SLOTS.map(() => new THREE.Color());
      Object.assign(shader.uniforms, {
        stDecT: {
          get value() {
            const d = mat.map && DECAL.get(mat.map);
            return d ? d.tex : blackTex();
          },
        },
        stDecW: {
          get value() {
            const d = mat.map && DECAL.get(mat.map);
            return (d && d.wts) || blackTex();
          },
        },
        stSlot: {
          get value() {
            const c = SLOTCOL.get(mat);
            for (let i = 0; i < 4; i++) slotCols[i].copy(c ? c[i] : mat.color);
            return slotCols;
          },
        },
      });
    }
    const sm = SMOOTHABLE.has(mat);
    if (sm)
      shader.uniforms.stSm = {
        get value() {
          return envSmooth ? 1 : 0;
        },
      };
    const S = SLOT.get(mat);
    const src = styleSrc(shader.vertexShader, shader.fragmentShader, dec, sm, !!S);
    shader.vertexShader = src.v;
    shader.fragmentShader = src.f;
    if (S) slotUniforms(shader, S);
  };
  proto.customProgramCacheKey = function () {
    return (
      (hasDecal(this) ? 'mech-cordon-style-2d' : 'mech-cordon-style-2') +
      (SMOOTHABLE.has(this) ? 's' : '') +
      (SLOT.has(this) ? 'slot' + SLOT_N : '')
    );
  };
}

// 合成材質的著色器：每個像素依 vMSlot 取那一組參數，取代原本來自材質 uniform 的值（diffuse、emissive、roughness、
// metalness、stCat、stTeam、stAuth、stFlat）。半透明（原本的材質變透明、或 visible 關掉）用網點丟棄像素
function slotUniforms(shader, S) {
  Object.assign(shader.uniforms, {
    stSa: { value: S.a },
    stSb: { value: S.b },
    stSc: { value: S.c },
    stSd: { value: S.d },
  });
}
// 合成材質的原始碼（和材質無關，styleSrc 一起快取）
function slotSrc(v0, f0) {
  const N = SLOT_N;
  let v = v0;
  v = 'attribute float mSlot;\nvarying float vMSlot;\n' + v;
  v = rep(v, '#include <begin_vertex>', '#include <begin_vertex>\nvMSlot = mSlot;');
  let f = f0;
  f = rep(
    f,
    'uniform float stCat, stOpq, stAuth, stFlat, stTeam, stNoCut;',
    `uniform float stOpq, stNoCut;
float stCat, stAuth, stFlat, stTeam;
varying float vMSlot;
uniform vec4 stSa[ ${N} ], stSb[ ${N} ], stSc[ ${N} ], stSd[ ${N} ];
vec3 stSlotCol, stSlotEmi;
float stSlotR, stSlotM;
vec4 stSlotFl;`,
  );
  f = rep(
    f,
    'void main() {',
    `void main() {
	int stSi = clamp( int( vMSlot + 0.5 ), 0, ${N - 1} );
	vec4 stA0 = stSa[ stSi ], stB0 = stSb[ stSi ], stC0 = stSc[ stSi ];
	stSlotFl = stSd[ stSi ];
	stSlotCol = stA0.rgb * diffuse;
	stCat = stA0.w;
	stSlotEmi = stB0.rgb + emissive;
	stTeam = stB0.w;
	stSlotR = stC0.x;
	stSlotM = stC0.y;
	stFlat = stC0.z;
	stAuth = stSlotFl.w;
	float stSlotA = stC0.w * opacity;
	if ( stSlotA < 0.999 && stSlotA <= fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) ) discard;`,
  );
  f = rep(f, 'vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( stSlotCol, 1.0 );');
  f = rep(f, 'vec3 c = diffuse;', 'vec3 c = stSlotCol;');
  f = rep(f, 'vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = stSlotEmi;');
  f = rep(
    f,
    MAP,
    'vec4 stPreMap = diffuseColor;\n' + MAP + '\ndiffuseColor = mix( stPreMap, diffuseColor, stSlotFl.x );',
  );
  f = rep(
    f,
    '#include <roughnessmap_fragment>',
    `float roughnessFactor = stSlotR;
#ifdef USE_ROUGHNESSMAP
	roughnessFactor *= mix( 1.0, texture2D( roughnessMap, vRoughnessMapUv ).g, stSlotFl.z );
#endif`,
  );
  f = rep(f, '#include <metalnessmap_fragment>', 'float metalnessFactor = stSlotM;');
  // 法線貼圖：style 已經把 normal_fragment_maps 展開，接在它最後的 NaN 檢查後面
  const NM = 'if ( any( isnan( normal ) ) || any( isinf( normal ) ) ) normal = nonPerturbedNormal;';
  f = rep(f, NM, NM + '\nnormal = normalize( mix( nonPerturbedNormal, normal, stSlotFl.y ) );');
  return [v, f];
}
