// Interactive architectural 3D house model rendered on DPR-scaled HTML5 Canvas.
// Supports smooth mouse-tracking rotation, pointer drag 360° orbit, directional lighting,
// warm glowing windows, and clean lifecycle teardown.

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale(v, s) {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function centroid(pts) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < pts.length; i++) {
    x += pts[i][0];
    y += pts[i][1];
    z += pts[i][2];
  }
  const n = pts.length || 1;
  return [x / n, y / n, z / n];
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function shadeColor(hex, intensity, warmTint = 0) {
  const [r, g, b] = hexToRgb(hex);
  const clamped = Math.max(0.28, Math.min(1.22, intensity));
  const rr = Math.min(255, Math.max(0, Math.round(r * clamped + warmTint * 16)));
  const gg = Math.min(255, Math.max(0, Math.round(g * clamped + warmTint * 9)));
  const bb = Math.min(255, Math.max(0, Math.round(b * clamped - warmTint * 4)));
  return `rgb(${rr},${gg},${bb})`;
}

function orientOutward(pts, insidePoint) {
  const e1 = sub(pts[1], pts[0]);
  const e2 = sub(pts[2], pts[0]);
  let n = normalize(cross(e1, e2));
  const c = centroid(pts);
  if (dot(n, sub(c, insidePoint)) < 0) {
    return { pts: pts.slice().reverse(), normal: scale(n, -1) };
  }
  return { pts, normal: n };
}

function faceQuadOnPlane(u0, v0, u1, v1, origin, uAxis, vAxis, nAxis, offset = 0) {
  const pt = (u, v) =>
    add(add(add(origin, scale(uAxis, u)), scale(vAxis, v)), scale(nAxis, offset));
  return [pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1)];
}

function buildHouseScene() {
  const faces = [];

  const addFace = (pts, normal, color, opts = {}) => {
    faces.push({
      pts,
      normal: normalize(normal),
      color,
      layer: opts.layer ?? 2,
      alpha: opts.alpha ?? 1,
      stroke: opts.stroke ?? null,
      strokeWidth: opts.strokeWidth ?? 0.6,
      emissive: opts.emissive ?? 0,
      doubleSided: Boolean(opts.doubleSided),
      decals: opts.decals || [],
    });
    return faces[faces.length - 1];
  };

  const addBox = (cx, y0, cz, w, h, d, colorOrMap, opts = {}) => {
    const hw = w / 2;
    const hd = d / 2;
    const x0 = cx - hw;
    const x1 = cx + hw;
    const y1 = y0 + h;
    const z0 = cz - hd;
    const z1 = cz + hd;
    const center = [cx, y0 + h / 2, cz];

    const c =
      typeof colorOrMap === 'string'
        ? { front: colorOrMap, back: colorOrMap, left: colorOrMap, right: colorOrMap, top: colorOrMap, bottom: colorOrMap }
        : colorOrMap;

    const defs = [
      { key: 'front', pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
      { key: 'back', pts: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] },
      { key: 'right', pts: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] },
      { key: 'left', pts: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]] },
      { key: 'top', pts: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]] },
      { key: 'bottom', pts: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]] },
    ];

    const created = {};
    for (const def of defs) {
      if (opts.skip && opts.skip.includes(def.key)) continue;
      const oriented = orientOutward(def.pts, center);
      created[def.key] = addFace(oriented.pts, oriented.normal, c[def.key] || c.front, {
        ...opts,
        decals: [],
      });
    }
    return created;
  };

  // Helper to attach recessed architectural windows/doors directly to a wall face
  // so they always draw cleanly on top of that exact face from every orbit angle.
  const addWindowDecal = (
    face,
    origin,
    uAxis,
    vAxis,
    nAxis,
    u0,
    v0,
    u1,
    v1,
    { cols = 2, rows = 1, frameColor = '#1c352b', sill = true, planter = false, glass = '#f7cf86' } = {}
  ) => {
    const pad = 0.055;
    // Subtle dark recess shadow frame
    face.decals.push({
      pts: faceQuadOnPlane(u0 - pad, v0 - pad, u1 + pad, v1 + pad, origin, uAxis, vAxis, nAxis, 0.014),
      color: frameColor,
      emissive: 0,
      alpha: 1,
    });
    // Warm glowing interior glass
    face.decals.push({
      pts: faceQuadOnPlane(u0, v0, u1, v1, origin, uAxis, vAxis, nAxis, 0.022),
      color: glass,
      emissive: 0.72,
      alpha: 1,
    });
    // Subtle diagonal glass sky reflection sheen
    const midU = u0 + (u1 - u0) * 0.44;
    const midU2 = u0 + (u1 - u0) * 0.66;
    face.decals.push({
      pts: [
        add(add(add(origin, scale(uAxis, u0 + 0.03)), scale(vAxis, v0 + 0.04)), scale(nAxis, 0.026)),
        add(add(add(origin, scale(uAxis, midU)), scale(vAxis, v1 - 0.03)), scale(nAxis, 0.026)),
        add(add(add(origin, scale(uAxis, midU2)), scale(vAxis, v1 - 0.03)), scale(nAxis, 0.026)),
        add(add(add(origin, scale(uAxis, u0 + (u1 - u0) * 0.25)), scale(vAxis, v0 + 0.04)), scale(nAxis, 0.026)),
      ],
      color: '#fff7e2',
      emissive: 0.9,
      alpha: 0.34,
    });
    // Vertical mullions
    for (let c = 1; c < cols; c++) {
      const u = u0 + ((u1 - u0) * c) / cols;
      face.decals.push({
        pts: faceQuadOnPlane(u - 0.018, v0, u + 0.018, v1, origin, uAxis, vAxis, nAxis, 0.03),
        color: frameColor,
        emissive: 0,
        alpha: 1,
      });
    }
    // Horizontal mullions
    for (let r = 1; r < rows; r++) {
      const v = v0 + ((v1 - v0) * r) / rows;
      face.decals.push({
        pts: faceQuadOnPlane(u0, v - 0.018, u1, v + 0.018, origin, uAxis, vAxis, nAxis, 0.03),
        color: frameColor,
        emissive: 0,
        alpha: 1,
      });
    }
    // Sill ledge
    if (sill) {
      face.decals.push({
        pts: faceQuadOnPlane(
          u0 - pad - 0.04,
          v0 - pad - 0.045,
          u1 + pad + 0.04,
          v0 - pad + 0.005,
          origin,
          uAxis,
          vAxis,
          nAxis,
          0.036
        ),
        color: '#e5ddd0',
        emissive: 0,
        alpha: 1,
      });
    }
    if (planter) {
      face.decals.push({
        pts: faceQuadOnPlane(u0 - 0.04, v0 - pad - 0.14, u1 + 0.04, v0 - pad - 0.02, origin, uAxis, vAxis, nAxis, 0.042),
        color: '#8e5134',
        emissive: 0,
        alpha: 1,
      });
      face.decals.push({
        pts: faceQuadOnPlane(u0 - 0.02, v0 - pad - 0.03, u1 + 0.02, v0 + 0.04, origin, uAxis, vAxis, nAxis, 0.05),
        color: '#3f7658',
        emissive: 0.05,
        alpha: 1,
      });
    }
  };

  // Helper for gabled pitched roof prism with thick terracotta eaves
  const addGabledRoof = (cx, yBase, cz, w, d, ridgeH, axis = 'x') => {
    const hw = w / 2;
    const hd = d / 2;
    const slab = 0.14;
    const inner = [cx, yBase + ridgeH * 0.35, cz];
    const roofFaces = {};

    if (axis === 'x') {
      const fl = [cx - hw, yBase, cz + hd];
      const fr = [cx + hw, yBase, cz + hd];
      const bl = [cx - hw, yBase, cz - hd];
      const br = [cx + hw, yBase, cz - hd];
      const rl = [cx - hw, yBase + ridgeH, cz];
      const rr = [cx + hw, yBase + ridgeH, cz];

      // Upper fascia vertices for roof slab thickness
      const flT = [fl[0], fl[1] + slab, fl[2]];
      const frT = [fr[0], fr[1] + slab, fr[2]];
      const blT = [bl[0], bl[1] + slab, bl[2]];
      const brT = [br[0], br[1] + slab, br[2]];
      const rlT = [rl[0], rl[1] + slab, rl[2]];
      const rrT = [rr[0], rr[1] + slab, rr[2]];

      const fs = orientOutward([flT, frT, rrT, rlT], inner);
      roofFaces.frontSlope = addFace(fs.pts, fs.normal, '#c46a3b', { layer: 2, stroke: '#9f4f28', strokeWidth: 0.8 });

      // Subtle architectural roof tile seams on front slope
      for (let i = 1; i <= 3; i++) {
        const t = i / 4;
        const pL = [flT[0] + (rlT[0] - flT[0]) * t, flT[1] + (rlT[1] - flT[1]) * t, flT[2] + (rlT[2] - flT[2]) * t];
        const pR = [frT[0] + (rrT[0] - frT[0]) * t, frT[1] + (rrT[1] - frT[1]) * t, frT[2] + (rrT[2] - frT[2]) * t];
        roofFaces.frontSlope.decals.push({
          pts: [
            add(pL, scale(fs.normal, 0.008)),
            add(pR, scale(fs.normal, 0.008)),
            add([pR[0], pR[1] - 0.015, pR[2] + 0.015], scale(fs.normal, 0.008)),
            add([pL[0], pL[1] - 0.015, pL[2] + 0.015], scale(fs.normal, 0.008)),
          ],
          color: '#a9552b',
          emissive: 0,
          alpha: 0.45,
        });
      }

      const bs = orientOutward([brT, blT, rlT, rrT], inner);
      roofFaces.backSlope = addFace(bs.pts, bs.normal, '#b65e32', { layer: 2, stroke: '#964923', strokeWidth: 0.8 });

      for (let i = 1; i <= 3; i++) {
        const t = i / 4;
        const pL = [blT[0] + (rlT[0] - blT[0]) * t, blT[1] + (rlT[1] - blT[1]) * t, blT[2] + (rlT[2] - blT[2]) * t];
        const pR = [brT[0] + (rrT[0] - brT[0]) * t, brT[1] + (rrT[1] - brT[1]) * t, brT[2] + (rrT[2] - brT[2]) * t];
        roofFaces.backSlope.decals.push({
          pts: [
            add(pR, scale(bs.normal, 0.008)),
            add(pL, scale(bs.normal, 0.008)),
            add([pL[0], pL[1] - 0.015, pL[2] - 0.015], scale(bs.normal, 0.008)),
            add([pR[0], pR[1] - 0.015, pR[2] - 0.015], scale(bs.normal, 0.008)),
          ],
          color: '#9b4b24',
          emissive: 0,
          alpha: 0.45,
        });
      }

      // Eave fascia bands (front & back)
      const fEave = orientOutward([fl, fr, frT, flT], inner);
      addFace(fEave.pts, fEave.normal, '#8f4421', { layer: 2 });
      const bEave = orientOutward([br, bl, blT, brT], inner);
      addFace(bEave.pts, bEave.normal, '#863f1e', { layer: 2 });

      // Side gable plaster triangles slightly inset from the roof overhang
      const gInset = 0.24;
      const gLeftPts = [
        [cx - hw + gInset, yBase, cz - hd + gInset],
        [cx - hw + gInset, yBase, cz + hd - gInset],
        [cx - hw + gInset, yBase + ridgeH - 0.02, cz],
      ];
      const gLeft = orientOutward(gLeftPts, inner);
      roofFaces.leftGable = addFace(gLeft.pts, gLeft.normal, '#ece5d8', { layer: 2 });

      const gRightPts = [
        [cx + hw - gInset, yBase, cz + hd - gInset],
        [cx + hw - gInset, yBase, cz - hd + gInset],
        [cx + hw - gInset, yBase + ridgeH - 0.02, cz],
      ];
      const gRight = orientOutward(gRightPts, inner);
      roofFaces.rightGable = addFace(gRight.pts, gRight.normal, '#f2ece1', { layer: 2 });

      // Thick left & right gable bargeboards (fascia trim)
      const lFrontTrim = orientOutward([fl, rl, rlT, flT], inner);
      addFace(lFrontTrim.pts, lFrontTrim.normal, '#1d362c', { layer: 2 });
      const lBackTrim = orientOutward([rl, bl, blT, rlT], inner);
      addFace(lBackTrim.pts, lBackTrim.normal, '#1d362c', { layer: 2 });
      const rFrontTrim = orientOutward([rr, fr, frT, rrT], inner);
      addFace(rFrontTrim.pts, rFrontTrim.normal, '#1d362c', { layer: 2 });
      const rBackTrim = orientOutward([br, rr, rrT, brT], inner);
      addFace(rBackTrim.pts, rBackTrim.normal, '#1d362c', { layer: 2 });

      // Soffit underside
      const bot = orientOutward([bl, br, fr, fl], inner);
      addFace(bot.pts, bot.normal, '#6d4b37', { layer: 2 });

      // Dark ridge cap beam
      addBox(cx, yBase + ridgeH + slab - 0.05, cz, w + 0.04, 0.12, 0.16, '#8f4421', { layer: 2 });
    }
    return roofFaces;
  };

  // Stylized multi-tiered architectural tree
  const addTree = (x, yBase, z, height = 1.9, radius = 0.62, leafHex = '#2d6a4f') => {
    const sides = 7;
    const trunkH = height * 0.34;
    const trunkR = radius * 0.18;
    const trunkCenter = [x, yBase + trunkH / 2, z];

    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const p0 = [x + Math.cos(a0) * trunkR, yBase, z + Math.sin(a0) * trunkR];
      const p1 = [x + Math.cos(a1) * trunkR, yBase, z + Math.sin(a1) * trunkR];
      const p2 = [x + Math.cos(a1) * trunkR * 0.8, yBase + trunkH, z + Math.sin(a1) * trunkR * 0.8];
      const p3 = [x + Math.cos(a0) * trunkR * 0.8, yBase + trunkH, z + Math.sin(a0) * trunkR * 0.8];
      const o = orientOutward([p0, p1, p2, p3], trunkCenter);
      addFace(o.pts, o.normal, '#6e4e38', { layer: 2 });
    }

    const tiers = [
      { y: yBase + trunkH * 0.82, r: radius, h: height * 0.44, col: leafHex },
      { y: yBase + trunkH * 0.82 + height * 0.25, r: radius * 0.78, h: height * 0.38, col: leafHex },
      { y: yBase + trunkH * 0.82 + height * 0.47, r: radius * 0.52, h: height * 0.3, col: '#3b7e5f' },
    ];
    for (const tier of tiers) {
      const apex = [x, tier.y + tier.h, z];
      const mid = [x, tier.y + tier.h * 0.3, z];
      for (let i = 0; i < sides; i++) {
        const a0 = (i / sides) * Math.PI * 2 + 0.15;
        const a1 = ((i + 1) / sides) * Math.PI * 2 + 0.15;
        const p0 = [x + Math.cos(a0) * tier.r, tier.y, z + Math.sin(a0) * tier.r];
        const p1 = [x + Math.cos(a1) * tier.r, tier.y, z + Math.sin(a1) * tier.r];
        const o = orientOutward([p0, p1, apex], mid);
        addFace(o.pts, o.normal, tier.col, { layer: 2 });
      }
      // Subtle base cap so looking upward keeps canopies solid
      const basePts = [];
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2 + 0.15;
        basePts.push([x + Math.cos(a) * tier.r, tier.y, z + Math.sin(a) * tier.r]);
      }
      const b = orientOutward(basePts, mid);
      addFace(b.pts, b.normal, '#1f4d39', { layer: 2 });
    }
  };

  // ==================== 1. GROUND PLINTH & LAWN ====================
  addBox(0, -0.44, 0, 8.6, 0.44, 7.1, {
    top: '#ddd6c9',
    front: '#c7beaf',
    back: '#beb5a6',
    left: '#c2b9aa',
    right: '#cdc5b7',
    bottom: '#9c9487',
  }, { layer: 1 });

  const lawn = addBox(0, 0, 0, 8.12, 0.08, 6.62, {
    top: '#719476',
    front: '#56785c',
    back: '#507055',
    left: '#527358',
    right: '#5c7f62',
    bottom: '#46614a',
  }, { layer: 1, skip: ['bottom'] });

  // Ground details attached cleanly to the lawn top face so they never flicker!
  if (lawn.top) {
    const lawnTopOrigin = [0, 0.08, 0];
    const uX = [1, 0, 0];
    const vZ = [0, 0, -1];
    const nY = [0, 1, 0];

    // Driveway stone slab leading to right garage
    lawn.top.decals.push({
      pts: faceQuadOnPlane(1.18, -3.26, 2.92, -1.2, lawnTopOrigin, uX, vZ, nY, 0.008),
      color: '#d8d1c5',
      emissive: 0,
      alpha: 1,
    });
    // Subtle driveway border seams
    for (let z = -2.75; z <= -1.6; z += 0.55) {
      lawn.top.decals.push({
        pts: faceQuadOnPlane(1.22, z, 2.88, z + 0.04, lawnTopOrigin, uX, vZ, nY, 0.012),
        color: '#bfb7a9',
        emissive: 0,
        alpha: 0.85,
      });
    }
    // Front stone pathway pavers from edge to porch steps
    for (let i = 0; i < 4; i++) {
      const zv = -3.05 + i * 0.36;
      lawn.top.decals.push({
        pts: faceQuadOnPlane(-0.08, zv, 0.78, zv + 0.25, lawnTopOrigin, uX, vZ, nY, 0.01),
        color: '#e3dcd0',
        emissive: 0,
        alpha: 1,
      });
    }
    // Rear warm timber patio deck
    lawn.top.decals.push({
      pts: faceQuadOnPlane(-2.25, 1.38, 1.15, 2.72, lawnTopOrigin, uX, vZ, nY, 0.012),
      color: '#b0865c',
      emissive: 0,
      alpha: 1,
    });
    for (let p = 1.56; p <= 2.62; p += 0.19) {
      lawn.top.decals.push({
        pts: faceQuadOnPlane(-2.23, p, 1.13, p + 0.03, lawnTopOrigin, uX, vZ, nY, 0.015),
        color: '#8f6944',
        emissive: 0,
        alpha: 0.6,
      });
    }
    // Subtle courtyard shadow under main house & garage
    lawn.top.decals.push({
      pts: faceQuadOnPlane(-2.55, -1.62, 3.15, 1.62, lawnTopOrigin, uX, vZ, nY, 0.004),
      color: '#4f7154',
      emissive: 0,
      alpha: 0.55,
    });
  }

  // ==================== 2. MAIN TWO-STORY HOUSE ====================
  const wallPalette = {
    front: '#f7f3eb',
    back: '#ece5d8',
    left: '#e7e0d2',
    right: '#f1ebe0',
    top: '#ede7db',
    bottom: '#d7cfc1',
  };

  // Stone foundation plinth skirt under main body
  addBox(-0.6, 0.08, 0.0, 3.7, 0.22, 3.0, '#c8c0b2', { layer: 2, skip: ['top', 'bottom'] });

  // Ground floor walls
  const gf = addBox(-0.6, 0.3, 0.0, 3.6, 1.56, 2.9, wallPalette, { layer: 2, skip: ['bottom'] });

  // Mid-floor architectural stringcourse trim
  addBox(-0.6, 1.84, 0.0, 3.76, 0.14, 3.04, '#e2d9c9', { layer: 2 });

  // Upper floor (slightly stepped back on front facade for balcony depth)
  const uf = addBox(-0.6, 1.98, -0.1, 3.6, 1.6, 2.7, wallPalette, { layer: 2, skip: ['bottom'] });

  // Ground floor front facade: living room window (left) + deep pine front door (right)
  if (gf.front) {
    const o = [0, 0, 1.45];
    const uX = [1, 0, 0];
    const vY = [0, 1, 0];
    const nZ = [0, 0, 1];
    addWindowDecal(gf.front, o, uX, vY, nZ, -2.05, 0.62, -0.78, 1.48, {
      cols: 3,
      rows: 1,
      planter: true,
    });
    // Front Door recess + deep pine door panels + brass lever handle + porch sconce
    gf.front.decals.push({
      pts: faceQuadOnPlane(-0.04, 0.3, 0.78, 1.56, o, uX, vY, nZ, 0.015),
      color: '#13221c',
      emissive: 0,
      alpha: 1,
    });
    gf.front.decals.push({
      pts: faceQuadOnPlane(0.03, 0.3, 0.71, 1.5, o, uX, vY, nZ, 0.022),
      color: '#214437',
      emissive: 0,
      alpha: 1,
    });
    // Transom glass above door
    gf.front.decals.push({
      pts: faceQuadOnPlane(0.1, 1.18, 0.64, 1.42, o, uX, vY, nZ, 0.028),
      color: '#f8d58e',
      emissive: 0.78,
      alpha: 1,
    });
    // Lower door inset panel
    gf.front.decals.push({
      pts: faceQuadOnPlane(0.12, 0.42, 0.62, 1.04, o, uX, vY, nZ, 0.027),
      color: '#19352b',
      emissive: 0,
      alpha: 1,
    });
    // Brass handle
    gf.front.decals.push({
      pts: faceQuadOnPlane(0.56, 0.8, 0.62, 0.86, o, uX, vY, nZ, 0.036),
      color: '#d8a653',
      emissive: 0.35,
      alpha: 1,
    });
    // Warm porch wall lantern beside door
    gf.front.decals.push({
      pts: faceQuadOnPlane(0.84, 1.14, 0.94, 1.32, o, uX, vY, nZ, 0.032),
      color: '#ffe09b',
      emissive: 0.95,
      alpha: 1,
    });
  }

  // Porch steps & cantilevered entry canopy
  addBox(0.36, 0.08, 1.72, 1.46, 0.14, 0.56, '#d9d1c3', { layer: 2 });
  addBox(0.36, 0.22, 1.6, 1.24, 0.1, 0.34, '#e5ddd0', { layer: 2 });
  addBox(0.36, 1.6, 1.66, 1.56, 0.11, 0.52, '#1d362c', { layer: 2 });
  addBox(-0.34, 0.22, 1.84, 0.08, 1.38, 0.08, '#9b6b43', { layer: 2 });
  addBox(1.06, 0.22, 1.84, 0.08, 1.38, 0.08, '#9b6b43', { layer: 2 });

  // Upper floor front facade: bedroom window (left) + glass balcony doors (right)
  if (uf.front) {
    const o = [0, 0, 1.25];
    const uX = [1, 0, 0];
    const vY = [0, 1, 0];
    const nZ = [0, 0, 1];
    addWindowDecal(uf.front, o, uX, vY, nZ, -2.02, 2.42, -0.82, 3.22, {
      cols: 2,
      rows: 1,
      planter: true,
    });
    addWindowDecal(uf.front, o, uX, vY, nZ, -0.06, 2.02, 0.84, 3.24, {
      cols: 2,
      rows: 1,
      sill: false,
      glass: '#f6cd82',
    });
  }

  // Front cantilevered balcony with translucent glass railing
  addBox(0.39, 1.86, 1.56, 1.66, 0.12, 0.62, '#dcd4c6', { layer: 2 });
  addFace(
    [[-0.4, 1.98, 1.83], [1.18, 1.98, 1.83], [1.18, 2.48, 1.83], [-0.4, 2.48, 1.83]],
    [0, 0, 1],
    '#b8d4cf',
    { layer: 2, alpha: 0.42, doubleSided: true, stroke: '#1c352b', strokeWidth: 1.0 }
  );
  addFace(
    [[1.18, 1.98, 1.83], [1.18, 1.98, 1.25], [1.18, 2.48, 1.25], [1.18, 2.48, 1.83]],
    [1, 0, 0],
    '#a7c6c0',
    { layer: 2, alpha: 0.42, doubleSided: true, stroke: '#1c352b', strokeWidth: 0.9 }
  );
  addFace(
    [[-0.4, 1.98, 1.25], [-0.4, 1.98, 1.83], [-0.4, 2.48, 1.83], [-0.4, 2.48, 1.25]],
    [-1, 0, 0],
    '#a7c6c0',
    { layer: 2, alpha: 0.42, doubleSided: true, stroke: '#1c352b', strokeWidth: 0.9 }
  );
  // Dark pine balcony handrail bars
  addBox(0.39, 2.48, 1.83, 1.62, 0.055, 0.06, '#1c352b', { layer: 2 });
  addBox(1.18, 2.48, 1.54, 0.06, 0.055, 0.6, '#1c352b', { layer: 2 });
  addBox(-0.4, 2.48, 1.54, 0.06, 0.055, 0.6, '#1c352b', { layer: 2 });

  // Left wall windows & modern vertical cedar slats accent
  if (gf.left) {
    const o = [-2.4, 0, 0];
    const uZ = [0, 0, 1];
    const vY = [0, 1, 0];
    const nX = [-1, 0, 0];
    addWindowDecal(gf.left, o, uZ, vY, nX, -0.55, 0.68, 0.62, 1.44, { cols: 2, rows: 1 });
  }
  if (uf.left) {
    const o = [-2.4, 0, 0];
    const uZ = [0, 0, 1];
    const vY = [0, 1, 0];
    const nX = [-1, 0, 0];
    addWindowDecal(uf.left, o, uZ, vY, nX, -0.82, 2.42, 0.1, 3.16, { cols: 2, rows: 1 });
    // Architectural timber accent slats
    for (let s = 0; s < 4; s++) {
      const zs = 0.42 + s * 0.15;
      uf.left.decals.push({
        pts: faceQuadOnPlane(zs, 2.02, zs + 0.07, 3.5, o, uZ, vY, nX, 0.025),
        color: '#a9774d',
        emissive: 0,
        alpha: 1,
      });
    }
  }

  // Right upper wall window (above garage roof)
  if (uf.right) {
    const o = [1.2, 0, 0];
    const uZ = [0, 0, -1];
    const vY = [0, 1, 0];
    const nX = [1, 0, 0];
    addWindowDecal(uf.right, o, uZ, vY, nX, -0.35, 2.48, 0.58, 3.18, { cols: 2, rows: 1 });
  }

  // Rear wall patio French doors & upper windows (for 360° orbit completeness!)
  if (gf.back) {
    const o = [0, 0, -1.45];
    const uX = [-1, 0, 0];
    const vY = [0, 1, 0];
    const nZ = [0, 0, -1];
    addWindowDecal(gf.back, o, uX, vY, nZ, -0.78, 0.34, 1.48, 1.54, {
      cols: 3,
      rows: 1,
      sill: false,
      glass: '#f6d28c',
    });
  }
  if (uf.back) {
    const o = [0, 0, -1.45];
    const uX = [-1, 0, 0];
    const vY = [0, 1, 0];
    const nZ = [0, 0, -1];
    addWindowDecal(uf.back, o, uX, vY, nZ, -0.82, 2.44, 0.14, 3.18, { cols: 2, rows: 1 });
    addWindowDecal(uf.back, o, uX, vY, nZ, 0.72, 2.44, 1.92, 3.18, { cols: 2, rows: 1 });
  }

  // ==================== 3. TERRACOTTA GABLED ROOF, DORMER & CHIMNEY ====================
  addGabledRoof(-0.6, 3.55, -0.1, 4.24, 3.3, 1.42, 'x');

  // Charming brick chimney on back-left roof slope
  addBox(-1.68, 3.9, -0.68, 0.56, 1.45, 0.56, {
    front: '#a4563b',
    back: '#944c34',
    left: '#9a4f36',
    right: '#ae5e42',
    top: '#4e3f38',
    bottom: '#4e3f38',
  }, { layer: 2 });
  addBox(-1.68, 5.32, -0.68, 0.68, 0.11, 0.68, '#d9cfc0', { layer: 2 });

  // ==================== 4. ATTACHED MODERN GARAGE WING ====================
  addBox(2.05, 0.08, 0.05, 1.9, 0.2, 2.48, '#c8c0b2', { layer: 2, skip: ['top', 'bottom'] });
  const garage = addBox(2.05, 0.28, 0.05, 1.84, 1.54, 2.38, {
    front: '#f3eee4',
    back: '#e6dfd1',
    left: '#e2dace',
    right: '#ede7db',
    top: '#e8e1d5',
    bottom: '#d7cfc1',
  }, { layer: 2, skip: ['left', 'bottom'] });

  // Garage front slatted timber door + sconce
  if (garage.front) {
    const o = [0, 0, 1.24];
    const uX = [1, 0, 0];
    const vY = [0, 1, 0];
    const nZ = [0, 0, 1];
    garage.front.decals.push({
      pts: faceQuadOnPlane(1.36, 0.28, 2.74, 1.48, o, uX, vY, nZ, 0.015),
      color: '#1b3128',
      emissive: 0,
      alpha: 1,
    });
    garage.front.decals.push({
      pts: faceQuadOnPlane(1.42, 0.28, 2.68, 1.42, o, uX, vY, nZ, 0.021),
      color: '#9e6f48',
      emissive: 0,
      alpha: 1,
    });
    // Horizontal cedar slats
    for (let y = 0.44; y <= 1.2; y += 0.2) {
      garage.front.decals.push({
        pts: faceQuadOnPlane(1.43, y, 2.67, y + 0.03, o, uX, vY, nZ, 0.026),
        color: '#7f5534',
        emissive: 0,
        alpha: 0.72,
      });
    }
    // Frosted garage top transom windows
    for (let c = 0; c < 3; c++) {
      const gx0 = 1.48 + c * 0.4;
      garage.front.decals.push({
        pts: faceQuadOnPlane(gx0, 1.18, gx0 + 0.34, 1.35, o, uX, vY, nZ, 0.029),
        color: '#f7d694',
        emissive: 0.65,
        alpha: 1,
      });
    }
    // Exterior warm sconce
    garage.front.decals.push({
      pts: faceQuadOnPlane(2.77, 1.15, 2.86, 1.31, o, uX, vY, nZ, 0.028),
      color: '#ffe09b',
      emissive: 0.92,
      alpha: 1,
    });
  }

  // Garage side & back windows
  if (garage.right) {
    const o = [2.97, 0, 0];
    const uZ = [0, 0, -1];
    const vY = [0, 1, 0];
    const nX = [1, 0, 0];
    addWindowDecal(garage.right, o, uZ, vY, nX, -0.45, 0.76, 0.55, 1.38, { cols: 2, rows: 1 });
  }
  if (garage.back) {
    const o = [0, 0, -1.14];
    const uX = [-1, 0, 0];
    const vY = [0, 1, 0];
    const nZ = [0, 0, -1];
    addWindowDecal(garage.back, o, uX, vY, nZ, -2.52, 0.76, -1.62, 1.38, { cols: 2, rows: 1 });
  }

  // Sleek terracotta mono-pitch roof on the garage wing
  {
    const gL = 1.16;
    const gR = 3.22;
    const gF = 1.48;
    const gB = -1.36;
    const yHigh = 2.28;
    const yLow = 1.82;
    const slab = 0.12;
    const inner = [2.15, 1.9, 0.05];

    const topSlope = orientOutward(
      [[gL, yHigh + slab, gF], [gR, yLow + slab, gF], [gR, yLow + slab, gB], [gL, yHigh + slab, gB]],
      inner
    );
    addFace(topSlope.pts, topSlope.normal, '#c46a3b', { layer: 2, stroke: '#9f4f28', strokeWidth: 0.75 });
    const fFascia = orientOutward(
      [[gL, yHigh, gF], [gR, yLow, gF], [gR, yLow + slab, gF], [gL, yHigh + slab, gF]],
      inner
    );
    addFace(fFascia.pts, fFascia.normal, '#1d362c', { layer: 2 });
    const bFascia = orientOutward(
      [[gR, yLow, gB], [gL, yHigh, gB], [gL, yHigh + slab, gB], [gR, yLow + slab, gB]],
      inner
    );
    addFace(bFascia.pts, bFascia.normal, '#1d362c', { layer: 2 });
    const rFascia = orientOutward(
      [[gR, yLow, gF], [gR, yLow, gB], [gR, yLow + slab, gB], [gR, yLow + slab, gF]],
      inner
    );
    addFace(rFascia.pts, rFascia.normal, '#8f4421', { layer: 2 });
    const gBot = orientOutward([[gL, yHigh, gB], [gR, yLow, gB], [gR, yLow, gF], [gL, yHigh, gF]], inner);
    addFace(gBot.pts, gBot.normal, '#6d4b37', { layer: 2 });
    // Small triangular wall fill under front/back sloped roof edges
    const wf = orientOutward([[1.2, 1.82, 1.24], [2.97, 1.82, 1.24], [1.2, 2.26, 1.24]], inner);
    addFace(wf.pts, wf.normal, '#f3eee4', { layer: 2 });
    const wb = orientOutward([[2.97, 1.82, -1.14], [1.2, 1.82, -1.14], [1.2, 2.26, -1.14]], inner);
    addFace(wb.pts, wb.normal, '#e6dfd1', { layer: 2 });
  }

  // ==================== 5. TREES & LANDSCAPING ====================
  addTree(-3.2, 0.08, -1.45, 2.55, 0.78, '#2d6a4f');
  addTree(-3.18, 0.08, 1.65, 1.65, 0.54, '#367559');
  addTree(3.25, 0.08, -1.85, 2.0, 0.64, '#2d6a4f');

  // Trimmed architectural boxwood hedges
  addBox(-1.68, 0.08, 2.2, 1.48, 0.34, 0.42, '#3d7252', { layer: 2 });
  addBox(-3.08, 0.08, -0.1, 0.42, 0.32, 1.32, '#356649', { layer: 2 });
  addBox(3.45, 0.08, 1.0, 0.36, 0.3, 1.15, '#3b6e50', { layer: 2 });

  return faces;
}

export function mountHouse3D(canvasEl) {
  const ctx = canvasEl.getContext('2d');
  if (!ctx) return () => {};

  const scene = buildHouseScene();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lightDir = normalize([-0.48, 0.74, 0.52]);

  const baseYaw = -0.52;
  const basePitch = 0.34;

  const state = {
    yaw: baseYaw,
    pitch: basePitch,
    targetYaw: baseYaw,
    targetPitch: basePitch,
    dragYaw: 0,
    dragPitch: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
    lastMoveAt: 0,
    hovering: false,
    width: 0,
    height: 0,
    dpr: 1,
    rafId: null,
    destroyed: false,
    startTime: performance.now(),
  };

  function resize() {
    const rect = canvasEl.parentElement?.getBoundingClientRect();
    const w = Math.max(280, Math.round(rect?.width || 560));
    const h = Math.max(300, Math.round(rect?.height || 460));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w !== state.width || h !== state.height || dpr !== state.dpr) {
      state.width = w;
      state.height = h;
      state.dpr = dpr;
      canvasEl.width = Math.round(w * dpr);
      canvasEl.height = Math.round(h * dpr);
      canvasEl.style.width = `${w}px`;
      canvasEl.style.height = `${h}px`;
    }
  }

  function rotatePoint(p, sinY, cosY, sinP, cosP) {
    // Rotate around Y (yaw)
    const x1 = p[0] * cosY + p[2] * sinY;
    const z1 = -p[0] * sinY + p[2] * cosY;
    const y1 = p[1] - 1.95; // Center vertical pivot nicely around house midsection
    // Rotate around X (pitch)
    const y2 = y1 * cosP - z1 * sinP;
    const z2 = y1 * sinP + z1 * cosP;
    return [x1, y2, z2];
  }

  function rotateNormal(n, sinY, cosY, sinP, cosP) {
    const x1 = n[0] * cosY + n[2] * sinY;
    const z1 = -n[0] * sinY + n[2] * cosY;
    const y2 = n[1] * cosP - z1 * sinP;
    const z2 = n[1] * sinP + z1 * cosP;
    return [x1, y2, z2];
  }

  function project(pt, camDist, fov, cx, cy) {
    const z = camDist - pt[2];
    const scaleFactor = fov / Math.max(2.0, z);
    return [cx + pt[0] * scaleFactor, cy - pt[1] * scaleFactor, pt[2]];
  }

  function drawPoly(pts, fill, stroke = null, strokeWidth = 0.6, alpha = 1) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.closePath();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = strokeWidth;
      ctx.lineJoin = 'round';
      ctx.stroke();
    } else {
      // Hairline seam bleed prevents antialiasing gaps between coplanar triangles/quads
      ctx.strokeStyle = fill;
      ctx.lineWidth = 0.55;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function renderFrame(now) {
    if (state.destroyed) return;
    resize();

    const t = (now - state.startTime) / 1000;
    const idleTime = (now - state.lastMoveAt) / 1000;
    const isIdle = !state.dragging && !reducedMotion && idleTime > 1.8;

    const swayYaw = isIdle ? Math.sin(t * 0.55) * 0.14 : 0;
    const swayPitch = isIdle ? Math.sin(t * 0.38) * 0.028 : 0;

    const desiredYaw = state.targetYaw + state.dragYaw + swayYaw;
    const desiredPitch = Math.max(0.1, Math.min(0.76, state.targetPitch + state.dragPitch + swayPitch));

    const ease = reducedMotion ? 1 : state.dragging ? 0.24 : 0.085;
    state.yaw += (desiredYaw - state.yaw) * ease;
    state.pitch += (desiredPitch - state.pitch) * ease;

    const { width: w, height: h, dpr } = state;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const floatY = reducedMotion ? 0 : Math.sin(t * 1.1) * 3.5;
    const cx = w * 0.5;
    const cy = h * 0.5 + floatY;
    const camDist = 18.5;
    const baseSize = Math.min(w, h);
    const fov = baseSize * 1.28;

    const sinY = Math.sin(state.yaw);
    const cosY = Math.cos(state.yaw);
    const sinP = Math.sin(state.pitch);
    const cosP = Math.cos(state.pitch);

    // Subtle soft studio glow behind house
    const glow = ctx.createRadialGradient(cx, cy - baseSize * 0.08, 12, cx, cy, baseSize * 0.54);
    glow.addColorStop(0, 'rgba(244, 214, 168, 0.28)');
    glow.addColorStop(0.55, 'rgba(232, 224, 208, 0.12)');
    glow.addColorStop(1, 'rgba(250, 248, 245, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Soft floating ground shadow underneath the stone plinth
    ctx.save();
    const shadowX = cx - Math.sin(state.yaw - baseYaw) * 12;
    const shadowY = cy + baseSize * 0.25 - floatY * 0.45;
    ctx.translate(shadowX, shadowY);
    ctx.scale(1, 0.34);
    const sh = ctx.createRadialGradient(0, 0, baseSize * 0.05, 0, 0, baseSize * 0.44);
    sh.addColorStop(0, 'rgba(20, 36, 30, 0.20)');
    sh.addColorStop(0.65, 'rgba(20, 36, 30, 0.07)');
    sh.addColorStop(1, 'rgba(20, 36, 30, 0)');
    ctx.fillStyle = sh;
    ctx.beginPath();
    ctx.arc(0, 0, baseSize * 0.44, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const drawList = [];
    for (let i = 0; i < scene.length; i++) {
      const f = scene[i];
      const rn = rotateNormal(f.normal, sinY, cosY, sinP, cosP);
      // Backface culling (camera is at +Z in view space)
      if (!f.doubleSided && rn[2] <= -0.02) continue;

      const worldPts = f.pts;
      const rPts = new Array(worldPts.length);
      const pPts = new Array(worldPts.length);
      let zSum = 0;
      for (let j = 0; j < worldPts.length; j++) {
        const rp = rotatePoint(worldPts[j], sinY, cosY, sinP, cosP);
        rPts[j] = rp;
        const pp = project(rp, camDist, fov, cx, cy);
        pPts[j] = pp;
        zSum += rp[2];
      }

      // World-space lighting dot product for warm sun + hemisphere ambient
      const ndotl = Math.max(0, dot(f.normal, lightDir));
      const skyBounce = 0.5 + 0.5 * f.normal[1];
      const intensity = 0.56 + ndotl * 0.42 + skyBounce * 0.14;
      const fill = f.emissive > 0 ? shadeColor(f.color, 0.92 + f.emissive * 0.15, 0.3) : shadeColor(f.color, intensity, ndotl * 0.35);

      drawList.push({
        face: f,
        pts2d: pPts,
        depth: zSum / worldPts.length,
        layer: f.layer,
        fill,
        intensity,
        ndotl,
      });
    }

    drawList.sort((a, b) => {
      if (a.layer !== b.layer) return a.layer - b.layer;
      return a.depth - b.depth;
    });

    for (let i = 0; i < drawList.length; i++) {
      const item = drawList[i];
      drawPoly(item.pts2d, item.fill, item.face.stroke, item.face.strokeWidth, item.face.alpha);

      // Draw coplanar architectural decals immediately on top of their parent face
      const decals = item.face.decals;
      if (decals && decals.length) {
        for (let k = 0; k < decals.length; k++) {
          const d = decals[k];
          const dp = new Array(d.pts.length);
          for (let j = 0; j < d.pts.length; j++) {
            const rp = rotatePoint(d.pts[j], sinY, cosY, sinP, cosP);
            dp[j] = project(rp, camDist, fov, cx, cy);
          }
          const dFill =
            d.emissive > 0
              ? shadeColor(d.color, 0.9 + d.emissive * 0.16, 0.4)
              : shadeColor(d.color, item.intensity * 0.98, item.ndotl * 0.25);
          drawPoly(dp, dFill, null, 0, d.alpha ?? 1);
        }
      }
    }

    state.rafId = requestAnimationFrame(renderFrame);
  }

  // Smooth global mouse tracking so the 3D house responds effortlessly across the landing page
  function onPointerMove(e) {
    if (state.dragging) {
      const dx = e.clientX - state.lastX;
      const dy = e.clientY - state.lastY;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      state.dragYaw += dx * 0.0085;
      state.dragPitch = Math.max(-0.24, Math.min(0.42, state.dragPitch + dy * 0.0055));
      state.lastMoveAt = performance.now();
      return;
    }

    const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    state.targetYaw = baseYaw + nx * 0.72;
    state.targetPitch = Math.max(0.14, Math.min(0.62, basePitch + ny * 0.22));
    state.lastMoveAt = performance.now();
  }

  function onPointerDown(e) {
    state.dragging = true;
    state.lastX = e.clientX;
    state.lastY = e.clientY;
    state.lastMoveAt = performance.now();
    canvasEl.classList.add('grabbing');
    try {
      canvasEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors on unsupported devices.
    }
  }

  function onPointerUp(e) {
    if (!state.dragging) return;
    state.dragging = false;
    canvasEl.classList.remove('grabbing');
    try {
      canvasEl.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors.
    }
  }

  function onDoubleClick() {
    state.dragYaw = 0;
    state.dragPitch = 0;
    state.targetYaw = baseYaw;
    state.targetPitch = basePitch;
    state.lastMoveAt = performance.now();
  }

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  canvasEl.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  canvasEl.addEventListener('dblclick', onDoubleClick);
  window.addEventListener('resize', resize, { passive: true });

  state.rafId = requestAnimationFrame(renderFrame);

  return () => {
    state.destroyed = true;
    if (state.rafId !== null) cancelAnimationFrame(state.rafId);
    window.removeEventListener('pointermove', onPointerMove);
    canvasEl.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    canvasEl.removeEventListener('dblclick', onDoubleClick);
    window.removeEventListener('resize', resize);
  };
}
