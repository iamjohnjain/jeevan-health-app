// Builds public/models/muscles-female.glb from public/models/muscles.glb.
//
// The source atlas (Z-Anatomy / BodyParts3D, see public/models/CREDITS.md)
// only ships a male figure, so the female build is the same mesh reshaped
// by one smooth deformation field: narrower shoulders, neck and waist,
// wider hips, fuller glutes and thighs, slimmer arms, a softer jaw and a
// bust. Every vertex moves by a function of its position only (plus a
// smoothed "how much of this is arm" weight), so muscles that touch stay
// touching and nothing tears. Normals are carried through the field's
// Jacobian, so the model's original shading survives.
//
// Coordinates: y up (feet -0.907 to head 0.90), x across (±), z forward.
//
//   node scripts/make-female-model.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const SRC = path.join(here, '../public/models/muscles.glb')
const OUT = path.join(here, '../public/models/muscles-female.glb')

// ─── GLB in/out ──────────────────────────────────────────────────────────────

function readGlb(file) {
  const b = fs.readFileSync(file)
  const jsonLen = b.readUInt32LE(12)
  const json = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8'))
  const binLen = b.readUInt32LE(20 + jsonLen)
  const bin = Buffer.from(b.subarray(28 + jsonLen, 28 + jsonLen + binLen))
  return { json, bin }
}

function writeGlb(file, json, bin) {
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8')
  const pad = (4 - (jsonBuf.length % 4)) % 4
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(pad, 0x20)])
  const binPad = (4 - (bin.length % 4)) % 4
  const binBuf = Buffer.concat([bin, Buffer.alloc(binPad)])
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binBuf.length, 8)
  const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonBuf.length, 0); jh.writeUInt32LE(0x4e4f534a, 4)
  const bh = Buffer.alloc(8); bh.writeUInt32LE(binBuf.length, 0); bh.writeUInt32LE(0x004e4942, 4)
  fs.writeFileSync(file, Buffer.concat([header, jh, jsonBuf, bh, binBuf]))
}

/** Byte offset of element i of a float VEC3 accessor. */
function vec3At(json, accessorIndex) {
  const a = json.accessors[accessorIndex]
  if (a.componentType !== 5126 || a.type !== 'VEC3') throw new Error('expected float VEC3')
  const bv = json.bufferViews[a.bufferView]
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0)
  const stride = bv.byteStride || 12
  return { count: a.count, at: i => base + i * stride }
}

// ─── Load every vertex ───────────────────────────────────────────────────────

const { json, bin: srcBin } = readGlb(SRC)
let bin = srcBin

const ARM_NODES = new Set([
  'biceps', 'brachialis', 'brachioradialis', 'forearm_extensors', 'forearm_flexors',
  'triceps_lateral', 'triceps_long', 'triceps_medial', 'hand_muscles',
  'anterior_delt', 'lateral_delt', 'posterior_delt',
])
// Not muscles: bones, tendons, see-through hand/foot skin, head. They take
// their arm weight from the muscles around them instead of defining it.
const CONTEXT_NODES = new Set(['body_context', 'context_bone', 'context_tendon', 'context_skin'])

const verts = [] // { p:[x,y,z], n:[x,y,z]|null, posOff, nrmOff, node }
const prims = [] // { posAcc, start, count }
for (const node of json.nodes) {
  if (node.mesh == null) continue
  for (const prim of json.meshes[node.mesh].primitives) {
    const P = vec3At(json, prim.attributes.POSITION)
    const N = prim.attributes.NORMAL != null ? vec3At(json, prim.attributes.NORMAL) : null
    const start = verts.length
    for (let i = 0; i < P.count; i++) {
      const o = P.at(i)
      const p = [bin.readFloatLE(o), bin.readFloatLE(o + 4), bin.readFloatLE(o + 8)]
      let n = null, no = -1
      if (N) { no = N.at(i); n = [bin.readFloatLE(no), bin.readFloatLE(no + 4), bin.readFloatLE(no + 8)] }
      verts.push({ p, n, posOff: o, nrmOff: no, node: node.name })
    }
    prims.push({ posAcc: prim.attributes.POSITION, start, count: P.count })
  }
}

// ─── Small math helpers ──────────────────────────────────────────────────────

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

// ─── Face: lift the baked shadow on the upper lip ────────────────────────────
// The head's baked shading puts a dark band between nose and mouth that
// reads as a moustache at app size. Lighten it (and the lip line a little).
{
  const prim = json.meshes[json.nodes.find(n => n.name === 'body_context').mesh].primitives[0]
  const P = vec3At(json, prim.attributes.POSITION)
  const ca = json.accessors[prim.attributes.COLOR_0], cv = json.bufferViews[ca.bufferView]
  const cbase = (cv.byteOffset || 0) + (ca.byteOffset || 0), cstride = cv.byteStride || 8
  for (let i = 0; i < P.count; i++) {
    const o = P.at(i)
    const x = Math.abs(bin.readFloatLE(o)), y = bin.readFloatLE(o + 4), z = bin.readFloatLE(o + 8)
    const front = smoothstep(0.06, 0.08, z) * (1 - smoothstep(0.02, 0.042, x))
    const lip = smoothstep(0.716, 0.724, y) * (1 - smoothstep(0.741, 0.75, y))
    const line = smoothstep(0.702, 0.707, y) * (1 - smoothstep(0.713, 0.718, y))
    const w = front * Math.max(0.85 * lip, 0.45 * line)
    if (w <= 0) continue
    for (let k = 0; k < 3; k++) {
      const off = cbase + i * cstride + k * 2
      const c = bin.readUInt16LE(off) / 65535
      bin.writeUInt16LE(Math.round(clamp(c + (0.8 - c) * w, 0, 1) * 65535), off)
    }
  }
}

/** Smooth curve through (y, value) control points — Catmull-Rom style
    cubic Hermite, flat beyond the ends. */
function curve(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0])
  const m = pts.map((_, i) => {
    if (i === 0 || i === pts.length - 1) return 0
    return (pts[i + 1][1] - pts[i - 1][1]) / (pts[i + 1][0] - pts[i - 1][0])
  })
  return y => {
    if (y <= pts[0][0]) return pts[0][1]
    if (y >= pts[pts.length - 1][0]) return pts[pts.length - 1][1]
    let i = 0
    while (y > pts[i + 1][0]) i++
    const [y0, v0] = pts[i], [y1, v1] = pts[i + 1]
    const h = y1 - y0, t = (y - y0) / h, t2 = t * t, t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * v1 + (t3 - t2) * h * m[i + 1]
  }
}

/** Table of values on a y grid, smoothed, then read back with linear
    interpolation between rows (rows are fine enough that it's smooth). */
function yTable(step, y0, y1, sample, smoothRows) {
  const rows = Math.round((y1 - y0) / step) + 1
  let v = Array.from({ length: rows }, (_, i) => sample(y0 + i * step))
  // fill gaps from the nearest filled row
  for (let i = 0; i < rows; i++) if (v[i] == null) {
    let d = 1
    while (v[i - d] == null && v[i + d] == null && d < rows) d++
    v[i] = v[i - d] ?? v[i + d]
  }
  for (let pass = 0; pass < smoothRows; pass++) {
    v = v.map((x, i) => {
      const a = v[Math.max(0, i - 1)], c = v[Math.min(rows - 1, i + 1)]
      return Array.isArray(x) ? x.map((xx, k) => (a[k] + 2 * xx + c[k]) / 4) : (a + 2 * x + c) / 4
    })
  }
  return y => {
    const f = clamp((y - y0) / step, 0, rows - 1)
    const i = Math.min(rows - 2, Math.floor(f)), t = f - i
    const a = v[i], c = v[i + 1]
    return Array.isArray(a) ? a.map((aa, k) => aa + (c[k] - aa) * t) : a + (c - a) * t
  }
}

// ─── Arm weight: 1 on the arms, 0 on the trunk, smooth between ───────────────

const SIGMA = 0.015, CUT = 0.045
const sources = verts.filter(v => !CONTEXT_NODES.has(v.node)).map(v => ({ p: v.p, w: ARM_NODES.has(v.node) ? 1 : 0 }))
const cell = CUT
const hash = new Map()
const key = (i, j, k) => `${i},${j},${k}`
for (const s of sources) {
  const k = key(Math.floor(s.p[0] / cell), Math.floor(s.p[1] / cell), Math.floor(s.p[2] / cell))
  if (!hash.has(k)) hash.set(k, [])
  hash.get(k).push(s)
}
function armWeight(x, y, z) {
  const ci = Math.floor(x / cell), cj = Math.floor(y / cell), ck = Math.floor(z / cell)
  let sw = 0, s = 0, best = Infinity, bestW = 0
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    const list = hash.get(key(ci + i, cj + j, ck + k))
    if (!list) continue
    for (const src of list) {
      const dx = src.p[0] - x, dy = src.p[1] - y, dz = src.p[2] - z
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 < best) { best = d2; bestW = src.w }
      if (d2 > CUT * CUT) continue
      const g = Math.exp(-d2 / (2 * SIGMA * SIGMA))
      sw += g; s += g * src.w
    }
  }
  if (sw > 1e-6) return s / sw
  if (best < Infinity) return bestW
  // Nothing within reach (deep inside a bone): decide by side distance.
  return Math.abs(x) > 0.2 ? 1 : 0
}

// ─── Arm centreline (right side; left is mirrored) ───────────────────────────

const armPts = verts.filter(v => ARM_NODES.has(v.node) && v.p[0] > 0)
const armCenter = yTable(0.01, -0.16, 0.62, y => {
  const band = armPts.filter(v => Math.abs(v.p[1] - y) < 0.012)
  if (band.length < 4) return null
  const cx = band.reduce((a, v) => a + v.p[0], 0) / band.length
  const cz = band.reduce((a, v) => a + v.p[2], 0) / band.length
  return [cx, cz]
}, 4)

// ─── Trunk depth centre (for front-to-back scaling) ──────────────────────────

const trunkPts = verts.filter(v => !ARM_NODES.has(v.node) && !CONTEXT_NODES.has(v.node) && Math.abs(v.p[0]) < 0.12)
const headPts = verts.filter(v => v.node === 'body_context')
const trunkZ = yTable(0.01, -0.9, 0.9, y => {
  const band = (y > 0.68 ? headPts : trunkPts).filter(v => Math.abs(v.p[1] - y) < 0.012)
  if (band.length < 4) return null
  let lo = Infinity, hi = -Infinity
  for (const v of band) { lo = Math.min(lo, v.p[2]); hi = Math.max(hi, v.p[2]) }
  return (lo + hi) / 2
}, 6)

// ─── Shape profile ───────────────────────────────────────────────────────────

// Side-to-side scale of the trunk, legs, neck and head by height.
const SX = curve([
  [0.90, 1.00], [0.80, 0.985], [0.73, 0.93], [0.67, 0.86], [0.61, 0.86],
  [0.55, 0.87], [0.47, 0.9], [0.38, 0.92], [0.29, 0.885], [0.21, 0.87],
  [0.13, 0.93], [0.05, 1.045], [-0.04, 1.08], [-0.14, 1.08], [-0.26, 1.03],
  [-0.38, 0.985], [-0.48, 0.955], [-0.62, 0.955], [-0.78, 0.975], [-0.92, 0.98],
])
// Front-to-back scale of the same, about the trunk's depth centre.
const SZ = curve([
  [0.90, 1.00], [0.79, 0.99], [0.72, 0.93], [0.66, 0.87], [0.60, 0.9],
  [0.50, 0.95], [0.38, 0.95], [0.28, 0.91], [0.20, 0.9], [0.10, 0.96],
  [0.00, 1.0], [-0.12, 1.03], [-0.26, 1.035], [-0.40, 0.99], [-0.50, 0.96],
  [-0.64, 0.95], [-0.80, 0.97], [-0.92, 0.98],
])
// Shoulder joint moves in with the narrower shoulders; the arms follow it.
const SHOULDER_X = 0.19
const ARM_SHIFT = SHOULDER_X * (1 - SX(0.55))
// Arm girth about its own centreline, by height.
const ARM_G = curve([
  [0.62, 0.9], [0.52, 0.85], [0.40, 0.84], [0.30, 0.86], [0.22, 0.89],
  [0.12, 0.87], [0.02, 0.9], [-0.06, 0.93], [-0.16, 0.94],
])
const WRIST_Y = 0.0, HAND_LEN = 0.95

// Bust: two soft mounds on the chest, fuller below the centre.
const BUST = { x: 0.093, y: 0.42, rx: 0.088, up: 0.1, down: 0.07, amp: 0.046, droop: 0.012, splay: 0.01 }
// Glutes: rounder and fuller at the back.
const GLUTE = { x: 0.072, y: 0.01, rx: 0.095, up: 0.11, down: 0.13, amp: 0.022 }
// Lower, softer traps for a sloped shoulder line.
const TRAP = { y0: 0.555, y1: 0.69, drop: 0.012 }

/** How fully a point sits on the chest's front surface (0 deep inside,
    1 on the skin) — the chest curves back toward the sides. */
function frontness(x, z) {
  const zf = 0.125 - 2.4 * x * x
  return smoothstep(zf - 0.06, zf - 0.012, z)
}
function backness(x, z) {
  const zb = -0.122 + 2.2 * x * x
  return smoothstep(-(zb + 0.06), -(zb + 0.012), -z)
}

function mound(x, y, m) {
  const dx = (Math.abs(x) - m.x) / m.rx
  const dy = (y - m.y) / (y > m.y ? m.up : m.down)
  const r2 = dx * dx + dy * dy
  if (r2 >= 1) return 0
  const f = 1 - r2
  return f * f
}

function deform(px, py, pz, wa) {
  const sgn = px < 0 ? -1 : 1
  // Trunk / legs / head
  const sx = SX(py), sz = SZ(py), zc = trunkZ(py)
  let tx = px * sx
  let ty = py
  let tz = zc + (pz - zc) * sz
  const b = mound(px, py, BUST) * frontness(px, pz)
  if (b > 0) {
    tz += BUST.amp * b
    ty -= BUST.droop * b
    tx += sgn * BUST.splay * b
  }
  const g = mound(px, py, GLUTE) * backness(px, pz)
  if (g > 0) tz -= GLUTE.amp * g
  const trap = smoothstep(TRAP.y0, TRAP.y0 + 0.05, py) * (1 - smoothstep(TRAP.y1 - 0.05, TRAP.y1, py)) *
    smoothstep(0.035, 0.09, Math.abs(px)) * (1 - smoothstep(0.17, 0.22, Math.abs(px)))
  ty -= TRAP.drop * trap

  // Arms
  const [cxR, cz] = armCenter(py)
  const cx = sgn * cxR
  const ag = ARM_G(py)
  let ax = cx + (px - cx) * ag - sgn * ARM_SHIFT
  let az = cz + (pz - cz) * ag
  let ay = py < WRIST_Y ? WRIST_Y + (py - WRIST_Y) * HAND_LEN : py

  return [
    tx + (ax - tx) * wa,
    ty + (ay - ty) * wa,
    tz + (az - tz) * wa,
  ]
}

// ─── Apply ───────────────────────────────────────────────────────────────────

const H = 1e-4
let done = 0
const t0 = Date.now()
for (const v of verts) {
  const [x, y, z] = v.p
  const F = (a, b, c) => deform(a, b, c, armWeight(a, b, c))
  const p1 = F(x, y, z)
  bin.writeFloatLE(p1[0], v.posOff); bin.writeFloatLE(p1[1], v.posOff + 4); bin.writeFloatLE(p1[2], v.posOff + 8)
  if (v.n) {
    // Jacobian columns by central differences; normal' = J^-T n.
    const c = []
    for (let k = 0; k < 3; k++) {
      const d = [0, 0, 0]; d[k] = H
      const a = F(x + d[0], y + d[1], z + d[2]), m = F(x - d[0], y - d[1], z - d[2])
      c.push([(a[0] - m[0]) / (2 * H), (a[1] - m[1]) / (2 * H), (a[2] - m[2]) / (2 * H)])
    }
    // J = [c0 c1 c2] as columns. Cofactor matrix = det * J^-T.
    const [a, b2, c2] = c
    const cof = [
      [b2[1] * c2[2] - b2[2] * c2[1], b2[2] * c2[0] - b2[0] * c2[2], b2[0] * c2[1] - b2[1] * c2[0]],
      [c2[1] * a[2] - c2[2] * a[1], c2[2] * a[0] - c2[0] * a[2], c2[0] * a[1] - c2[1] * a[0]],
      [a[1] * b2[2] - a[2] * b2[1], a[2] * b2[0] - a[0] * b2[2], a[0] * b2[1] - a[1] * b2[0]],
    ]
    // (J^-T n) ∝ cof^T-rows… cof[k] is the k-th column of det*J^-T's transpose,
    // i.e. n' = Σ_k n_k * cof[k].
    const n = v.n
    let nx = n[0] * cof[0][0] + n[1] * cof[1][0] + n[2] * cof[2][0]
    let ny = n[0] * cof[0][1] + n[1] * cof[1][1] + n[2] * cof[2][1]
    let nz = n[0] * cof[0][2] + n[1] * cof[1][2] + n[2] * cof[2][2]
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len; ny /= len; nz /= len
    bin.writeFloatLE(nx, v.nrmOff); bin.writeFloatLE(ny, v.nrmOff + 4); bin.writeFloatLE(nz, v.nrmOff + 8)
  }
  if (++done % 10000 === 0) process.stdout.write(`  ${done}/${verts.length}\n`)
}

// Accessor bounds (three.js builds bounding boxes/spheres from these).
for (const pr of prims) {
  const acc = json.accessors[pr.posAcc]
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  const P = vec3At(json, pr.posAcc)
  for (let i = 0; i < P.count; i++) {
    const o = P.at(i)
    for (let k = 0; k < 3; k++) {
      const val = bin.readFloatLE(o + 4 * k)
      min[k] = Math.min(min[k], val); max[k] = Math.max(max[k], val)
    }
  }
  acc.min = min; acc.max = max
}

// ─── Hair: a combed-back cap and a bun ───────────────────────────────────────
//
// A shell offset a few millimetres off the scalp, clipped to a smooth
// hairline, smoothed by Phong tessellation, with shallow grooves that run
// back toward the bun. Added as its own "hair" node (neutral, not tappable).

const headNode = json.nodes.find(n => n.name === 'body_context')
const headPrim = json.meshes[headNode.mesh].primitives[0]
function readVec3(accIndex) {
  const A = vec3At(json, accIndex), out = []
  for (let i = 0; i < A.count; i++) { const o = A.at(i); out.push([bin.readFloatLE(o), bin.readFloatLE(o + 4), bin.readFloatLE(o + 8)]) }
  return out
}
function readIndices(accIndex) {
  const a = json.accessors[accIndex], bv = json.bufferViews[a.bufferView]
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0), out = []
  for (let i = 0; i < a.count; i++) out.push(a.componentType === 5123 ? bin.readUInt16LE(base + i * 2) : bin.readUInt32LE(base + i * 4))
  return out
}
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

const HP = readVec3(headPrim.attributes.POSITION)
const HI = readIndices(headPrim.indices)

// Cranium centre from the top of the (already reshaped) head.
const top = HP.filter(p => p[1] > 0.8)
const HC = [0, 0.795, top.reduce((a, p) => a + p[2], 0) / top.length]
// The head's own normals can't be trusted for this: part of it is wound the
// other way (the material is double-sided, so it never showed). Rebuild
// smooth normals from its faces, each turned to face away from the cranium.
const HN = (() => {
  const keyOf = p => p.map(c => c.toFixed(6)).join(',')
  const ids = new Map(), wid = HP.map(p => { const k = keyOf(p); if (!ids.has(k)) ids.set(k, ids.size); return ids.get(k) })
  const accN = Array.from({ length: ids.size }, () => [0, 0, 0])
  for (let t = 0; t < HI.length; t += 3) {
    const [a, b, c] = [HI[t], HI[t + 1], HI[t + 2]]
    let fn = cross(sub(HP[b], HP[a]), sub(HP[c], HP[a]))
    const cen = mul(add(add(HP[a], HP[b]), HP[c]), 1 / 3)
    if (dot(fn, sub(cen, HC)) < 0) fn = mul(fn, -1)
    for (const i of [a, b, c]) { const w = accN[wid[i]]; w[0] += fn[0]; w[1] += fn[1]; w[2] += fn[2] }
  }
  return HP.map((_, i) => norm(accN[wid[i]]))
})()
// Hairline as the height (on the unit sphere round HC) it sits at, by angle
// round the head: high on the forehead, over the ears, low at the nape.
const hairline = th => 0.0325 + 0.495 * Math.cos(th) - 0.0875 * Math.cos(2 * th)
function phi(p) {
  const d = norm(sub(p, HC))
  return d[1] - hairline(Math.atan2(d[0], d[2]))
}

// 1. Clip the head's triangles to the hairline (phi > 0), sharing cut points.
const cap = { P: [], N: [], F: [], T: [] }
const capIndex = new Map()
function capVert(key, p, n) {
  if (capIndex.has(key)) return capIndex.get(key)
  const i = cap.P.length
  cap.P.push(p); cap.N.push(norm(n)); cap.F.push(phi(p))
  capIndex.set(key, i)
  return i
}
const vKey = i => `v${HP[i].map(c => c.toFixed(6)).join(',')}`
const ePoint = (a, b) => {
  const fa = phi(HP[a]), fb = phi(HP[b]), t = fa / (fa - fb)
  const lo = Math.min(a, b) === a ? [a, b, t] : [b, a, 1 - t]
  const p = lerp3(HP[lo[0]], HP[lo[1]], lo[2])
  const key = `e${p.map(c => c.toFixed(6)).join(',')}`
  return capVert(key, p, lerp3(HN[lo[0]], HN[lo[1]], lo[2]))
}
for (let t = 0; t < HI.length; t += 3) {
  const tri = [HI[t], HI[t + 1], HI[t + 2]]
  const inside = tri.map(i => phi(HP[i]) > 0)
  const nIn = inside.filter(Boolean).length
  if (nIn === 0) continue
  const v = i => capVert(vKey(i), HP[i], HN[i])
  if (nIn === 3) { cap.T.push(tri.map(v)); continue }
  // rotate so the odd one out is first
  let r = 0
  while (nIn === 1 ? !inside[r] : inside[r]) r++
  const [a, b, c] = [tri[r], tri[(r + 1) % 3], tri[(r + 2) % 3]]
  if (nIn === 1) {
    cap.T.push([v(a), ePoint(a, b), ePoint(a, c)])
  } else {
    const ab = ePoint(a, b), ac = ePoint(a, c)
    cap.T.push([ab, v(b), v(c)], [ab, v(c), ac])
  }
}

// 2. Two rounds of Phong-tessellated midpoint subdivision for a smooth shell.
function subdivide(m) {
  const out = { P: [...m.P], N: [...m.N], F: [...m.F], T: [] }
  const mids = new Map()
  const mid = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`
    if (mids.has(key)) return mids.get(key)
    const c = mul(add(m.P[a], m.P[b]), 0.5)
    const pa = sub(c, mul(m.N[a], dot(sub(c, m.P[a]), m.N[a])))
    const pb = sub(c, mul(m.N[b], dot(sub(c, m.P[b]), m.N[b])))
    const i = out.P.length
    out.P.push(lerp3(c, mul(add(pa, pb), 0.5), 0.75))
    out.N.push(norm(add(m.N[a], m.N[b])))
    out.F.push((m.F[a] + m.F[b]) / 2)
    mids.set(key, i)
    return i
  }
  for (const [a, b, c] of m.T) {
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
    out.T.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca])
  }
  return out
}
let shell = subdivide(subdivide(cap))

// Bun position: up and back on the crown.
const BUN_DIR = norm([0, 0.78, -0.63])
let crown = null
for (const p of shell.P) { if (!crown || dot(sub(p, HC), BUN_DIR) > dot(sub(crown, HC), BUN_DIR)) crown = p }
const BUN_C = add(crown, mul(BUN_DIR, 0.024))

// 3. Offset off the scalp: thin at the hairline, fuller on top, with
//    grooves that fan out from the bun.
const bunAxis = BUN_DIR
const bx = norm(cross([1, 0, 0], bunAxis)), by = cross(bunAxis, bx)
shell.P = shell.P.map((p, i) => {
  const f = Math.max(0, shell.F[i])
  const d = norm(sub(p, BUN_C))
  const az = Math.atan2(dot(d, by), dot(d, bx))
  const groove = 0.0011 * Math.sin(az * 46) * smoothstep(0.02, 0.12, f)
  const thick = 0.0022 + 0.0085 * smoothstep(0, 0.32, f) + groove
  return add(p, mul(shell.N[i], thick))
})

// 4. The bun: an ellipsoid with a gentle twist in its surface.
const bun = { P: [], T: [], ao: [] }
{
  const LAT = 20, LON = 40, R = [0.037, 0.03, 0.037] // across, along axis, across
  const ax = norm(cross([0, 1, 0], bunAxis)).map(c => -c) // x-ish
  const az2 = cross(bunAxis, ax)
  for (let i = 0; i <= LAT; i++) {
    const v = i / LAT, th = v * Math.PI
    for (let j = 0; j < LON; j++) {
      const u = j / LON, ph = u * Math.PI * 2
      const twist = 1 + 0.07 * Math.sin(ph * 7 + th * 5) * Math.sin(th)
      const cx = Math.sin(th) * Math.cos(ph) * R[0] * twist
      const cy = Math.cos(th) * R[1] * (1 + 0.04 * Math.sin(ph * 7 + th * 5) * Math.sin(th))
      const cz = Math.sin(th) * Math.sin(ph) * R[2] * twist
      bun.P.push(add(BUN_C, add(add(mul(ax, cx), mul(bunAxis, cy)), mul(az2, cz))))
      bun.ao.push(0.66 + 0.18 * (Math.cos(th) * 0.5 + 0.5))
    }
  }
  for (let i = 0; i < LAT; i++) for (let j = 0; j < LON; j++) {
    const a = i * LON + j, b = i * LON + (j + 1) % LON, c = (i + 1) * LON + j, d = (i + 1) * LON + (j + 1) % LON
    if (i > 0) bun.T.push([a, b, c])
    if (i < LAT - 1) bun.T.push([b, d, c])
  }
}

// 5. One mesh: cap + bun, normals from the final surface (welded by
//    position so tessellation seams don't show).
const HAIR_P = [...shell.P, ...bun.P]
const HAIR_T = [...shell.T, ...bun.T.map(t => t.map(i => i + shell.P.length))]
const HAIR_AO = [...shell.F.map(f => 0.6 + 0.2 * smoothstep(0, 0.25, Math.max(0, f))), ...bun.ao]
const weld = new Map(), wid = HAIR_P.map(p => {
  const k = p.map(c => c.toFixed(5)).join(',')
  if (!weld.has(k)) weld.set(k, weld.size)
  return weld.get(k)
})
const acc = Array.from({ length: weld.size }, () => [0, 0, 0])
for (const t of HAIR_T) {
  // The source mesh's winding is mixed, and three.js flips the normal of any
  // face it sees from behind — so wind every face outward.
  const centre = t[2] >= shell.P.length ? BUN_C : HC
  if (dot(cross(sub(HAIR_P[t[1]], HAIR_P[t[0]]), sub(HAIR_P[t[2]], HAIR_P[t[0]])), sub(HAIR_P[t[0]], centre)) < 0) [t[1], t[2]] = [t[2], t[1]]
  const [a, b, c] = t
  const fn = cross(sub(HAIR_P[b], HAIR_P[a]), sub(HAIR_P[c], HAIR_P[a]))
  for (const i of [a, b, c]) { const w = acc[wid[i]]; w[0] += fn[0]; w[1] += fn[1]; w[2] += fn[2] }
}
const HAIR_N = HAIR_P.map((_, i) => norm(acc[wid[i]]))
// Face outward: the cap's triangles keep the head's winding; make sure the
// bun's normals point away from its centre too.
for (let i = shell.P.length; i < HAIR_P.length; i++) {
  if (dot(HAIR_N[i], sub(HAIR_P[i], BUN_C)) < 0) HAIR_N[i] = mul(HAIR_N[i], -1)
}

// 6. Append to the GLB.
function appendView(buf, target) {
  const pad = (4 - (bin.length % 4)) % 4
  const offset = bin.length + pad
  bin = Buffer.concat([bin, Buffer.alloc(pad), buf])
  json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, target })
  return json.bufferViews.length - 1
}
{
  const n = HAIR_P.length
  const pos = Buffer.alloc(n * 12), nrm = Buffer.alloc(n * 12), col = Buffer.alloc(n * 8)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  HAIR_P.forEach((p, i) => {
    for (let k = 0; k < 3; k++) {
      pos.writeFloatLE(p[k], i * 12 + k * 4); nrm.writeFloatLE(HAIR_N[i][k], i * 12 + k * 4)
      min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k])
    }
    const c = Math.round(clamp(HAIR_AO[i], 0, 1) * 65535)
    col.writeUInt16LE(c, i * 8); col.writeUInt16LE(c, i * 8 + 2); col.writeUInt16LE(c, i * 8 + 4); col.writeUInt16LE(65535, i * 8 + 6)
  })
  const big = n > 65535
  const idx = Buffer.alloc(HAIR_T.length * 3 * (big ? 4 : 2))
  HAIR_T.flat().forEach((v, i) => big ? idx.writeUInt32LE(v, i * 4) : idx.writeUInt16LE(v, i * 2))
  const acc0 = json.accessors.length
  json.accessors.push(
    { bufferView: appendView(pos, 34962), componentType: 5126, count: n, type: 'VEC3', min, max },
    { bufferView: appendView(nrm, 34962), componentType: 5126, count: n, type: 'VEC3' },
    { bufferView: appendView(col, 34962), componentType: 5123, normalized: true, count: n, type: 'VEC4' },
    { bufferView: appendView(idx, 34963), componentType: big ? 5125 : 5123, count: HAIR_T.length * 3, type: 'SCALAR' },
  )
  json.meshes.push({ name: 'hair', primitives: [{ attributes: { POSITION: acc0, NORMAL: acc0 + 1, COLOR_0: acc0 + 2 }, indices: acc0 + 3, material: headPrim.material }] })
  json.nodes.push({ name: 'hair', mesh: json.meshes.length - 1 })
  json.scenes[json.scene ?? 0].nodes.push(json.nodes.length - 1)
  json.buffers[0].byteLength = bin.length
  console.log(`hair: ${n} vertices, ${HAIR_T.length} triangles`)
}

json.asset = { ...json.asset, extras: { ...(json.asset?.extras ?? {}), note: 'Female build reshaped from muscles.glb by scripts/make-female-model.mjs. CC BY-SA 4.0, see CREDITS.md.' } }
writeGlb(OUT, json, bin)
console.log(`wrote ${path.relative(process.cwd(), OUT)} (${verts.length} vertices, ${((Date.now() - t0) / 1000).toFixed(1)}s)`)
