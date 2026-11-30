import {paintOrnament} from './jewel-ornaments.mjs';
import {jewelGrain, jewelSurface} from './jewel-materials.mjs';

const rad = Math.PI / 180;
export const EAR_PATCH_SIZE = 128;
const pixel = ([x, y]) => [x * 768, y * 768];
const uv = ([x, y]) => [x / 768, y / 768];

function gradient(ctx, y, height, metal, surface) {
  const fill = ctx.createLinearGradient(-height * surface.lightX * .35, y, 0, y + height);
  const highlight = Math.max(.12, Math.min(.43, .29 + (surface.lightY + .43) * .64));
  fill.addColorStop(0, metal[1]);
  fill.addColorStop(highlight, metal[2]);
  fill.addColorStop(Math.max(.54, highlight + .33 * surface.roughness), metal[1]);
  fill.addColorStop(1, metal[0]);
  return fill;
}

function camera(pose, gain = 1) {
  const yaw = (pose.yaw ?? 0) * gain * rad;
  const pitch = (pose.pitch ?? 0) * gain * rad;
  const roll = (pose.roll ?? 0) * gain * rad;
  const [cy, sy, cp, sp, cr, sr] = [
    Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)
  ];
  return ([x, y, z]) => {
    const horizontal = cy * x + sy * z;
    const depth = cy * z - sy * x;
    const vertical = cp * y - sp * depth;
    return [cr * horizontal - sr * vertical, sr * horizontal + cr * vertical];
  };
}

function trace(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
}

function paintCoverage(ctx, polygon, project, operation, {color = '#ffffff', keepPixelWidth = false, feather = .65} = {}) {
  if (!polygon) return;
  ctx.save();
  ctx.globalCompositeOperation = operation;
  ctx.fillStyle = color;
  ctx.filter = keepPixelWidth ? 'none' : `blur(${feather}px)`;
  trace(ctx, polygon.map(point => pixel(project(uv(point)))));
  ctx.closePath();
  ctx.fill();
  if (keepPixelWidth) {
    // Preserve the core of a fibre when a side view compresses it below
    // a texel. The canvas still antialiases the edge.
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  ctx.restore();
}

function eraseCoverage(ctx, polygon, project) {
  paintCoverage(ctx, polygon, project, 'destination-out');
}

function clipEarPatch(ctx, x, y) {
  ctx.beginPath();
  ctx.rect(x, y, EAR_PATCH_SIZE, EAR_PATCH_SIZE);
  ctx.clip();
}

function paintHoopArc(ctx, arc, width, color, tapered) {
  if (!tapered) {
    trace(ctx, arc.map(sample => sample.point));
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
    return;
  }
  const outer = [], inner = [];
  for (const [i, {point: [x, y], weight}] of arc.entries()) {
    const [ax, ay] = arc[Math.max(0, i - 1)].point;
    const [bx, by] = arc[Math.min(arc.length - 1, i + 1)].point;
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const radius = width * weight / 2;
    const dx = (ay - by) * radius / length;
    const dy = (bx - ax) * radius / length;
    outer.push([x + dx, y + dy]);
    inner.push([x - dx, y - dy]);
  }
  trace(ctx, [...outer, ...inner.reverse()]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawHoop(ctx, item, mount, project, projectOffset, contact, surface) {
  const radius = item.diameter / 2;
  const verticalRadius = (item.height ?? item.diameter) / 2;
  const attachment = 0.72;
  const taper = item.taper ?? 0;
  const curve = value => item.profile === 'angular' ? Math.sign(value) * Math.abs(value) ** 0.59 : value;
  const across = theta => curve(Math.sin(theta)) *
    (item.profile === 'teardrop' ? 0.76 - 0.24 * Math.cos(theta) : 1);
  const centerline = theta => projectOffset([
    0, verticalRadius * (curve(Math.cos(attachment)) - curve(Math.cos(theta))),
    radius * (across(theta) - across(attachment))
  ]);
  const arc = (from, to, steps) => Array.from({length: steps + 1}, (_, i) => {
    const theta = from + (to - from) * i / steps;
    return {point: centerline(theta), weight: 1 - taper * (1 + Math.cos(theta)) / 2};
  });
  const rear = arc(Math.PI, 2 * Math.PI + attachment, 30);
  const front = arc(attachment, Math.PI, 24);
  const [dark, mid, light] = item.metal;
  const [x, y] = front[0].point;
  const height = Math.max(4, front.at(-1).point[1] - y);
  const paint = (samples, width, color) => paintHoopArc(ctx, samples, width, color, taper > 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  paint(rear, item.thickness, dark);
  paint(rear, item.thickness * 0.59, mid);
  eraseCoverage(ctx, mount.silhouette, project);
  if (contact) shadeLobeContact(ctx, mount, project, x, y, 3.8);

  paint(front, item.thickness, dark);
  paint(front, item.thickness * 0.79, gradient(ctx, y, height, [mid, mid, light], surface));
  const glint = Math.max(1, 2 + Math.round((surface.lightX + .55) * 5));
  trace(ctx, front.slice(glint, glint + 12).map(({point: [x, y]}) => [x - 0.35, y - 0.18]));
  ctx.globalAlpha = .82 - .43 * surface.roughness;
  ctx.lineWidth = item.thickness * 0.23;
  ctx.strokeStyle = light;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function fillPearl(ctx, x, y, width, height, colors, surface) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(width, height);
  const nacre = ctx.createRadialGradient(surface.lightX, surface.lightY, 0.06, 0, 0, 1);
  nacre.addColorStop(0, colors[2]);
  nacre.addColorStop(0.68, colors[1]);
  nacre.addColorStop(1, colors[0]);
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fillStyle = nacre;
  ctx.fill();
  if (width >= 3 && surface.tile) {
    ctx.clip();
    jewelGrain(ctx, surface, -1, -1, 2, 2);
  }
  ctx.restore();
}

function drawStud(ctx, item, projectOffset, surface) {
  const r = item.diameter / 2;
  if (item.studShape === 'pearl' || item.studShape === 'dome') {
    const [x, y] = projectOffset([0, 0, r * 0.65]);
    fillPearl(ctx, x, y, r, r, item.metal, surface);
    return;
  }
  const setPearl = item.studShape === 'set-pearl';
  const cobalt = item.studShape === 'cobalt-rect';
  const width = item.studShape === 'oval' || setPearl ? r * 0.72 : r;
  const depth = item.ornament ? 1.6 : 2.3;
  const [x, y] = projectOffset([0, 0, 0]);
  const [fx, fy] = projectOffset([0, 0, depth]);
  const [ux, uy] = projectOffset([1, 0, depth]);
  const [vx, vy] = projectOffset([0, 1, depth]);
  const axes = [ux - fx, uy - fy, vx - fx, vy - fy];
  if (item.ornament) {
    const palette = item.inset ?? item.metal;
    ctx.transform(...axes, x, y);
    const ornament = item.relief ?? item.ornament;
    paintOrnament(ctx, ornament, 0, 0, ...item.pendant, item.metal, undefined, true);
    ctx.setTransform(...axes, fx, fy);
    paintOrnament(ctx, ornament, 0, 0, ...item.pendant, palette, item.accent, false, 0, surface);
    return;
  }
  const rim = (px, py, fill) => {
    ctx.setTransform(...axes, px, py);
    ctx.beginPath();
    if (cobalt) ctx.roundRect(-r * 0.68, -r, r * 1.36, r * 2, r * 0.33);
    else ctx.ellipse(0, 0, width, r, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  rim(x, y, item.metal[0]);
  rim((x + fx) / 2, (y + fy) / 2, item.metal[0]);
  ctx.setTransform(...axes, fx, fy);
  const face = ctx.createRadialGradient(r * surface.lightX, r * surface.lightY, 0, 0, 0, r);
  face.addColorStop(0, item.metal[2]);
  face.addColorStop(0.66, item.metal[1]);
  face.addColorStop(1, item.metal[0]);
  rim(fx, fy, face);
  grainInPath(ctx, surface, -r, -r, 2 * r, 2 * r);
  if (setPearl) fillPearl(ctx, 0, -0.45, width * 0.71, r * 0.58, item.inset, surface);
  if (cobalt) {
    ctx.beginPath();
    ctx.roundRect(-r * 0.14, r * 0.05, r * 0.28, r * 0.61, r * 0.09);
    ctx.fillStyle = item.accent;
    ctx.fill();
  }
}

function grainInPath(ctx, surface, x, y, w, h) {
  if (!surface.tile) return;
  ctx.save();
  ctx.clip();
  jewelGrain(ctx, surface, x, y, w, h);
  ctx.restore();
}

function drawDrop(ctx, item, projectOffset, side, surface) {
  const [x, y] = projectOffset([0, 0, 0]);
  const [rightX, rightY] = projectOffset([1, 0, 0]);
  const [downX, downY] = projectOffset([0, 1, 0]);
  const [w, h] = item.pendant;
  const [dark, mid, light] = item.metal;
  const top = item.hang;
  const center = top + h / 2;
  const palm = item.design === 'gold-palm';
  const ornament = palm ? 'palm' : item.relief ?? item.ornament;
  ctx.transform(rightX - x, rightY - y, downX - x, downY - y, x, y);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  const attachmentEnd = top + (ornament ? h * 0.15 : 0.8);
  ctx.bezierCurveTo(-1.6, top * 0.3, 1.8, top * 0.6, 0, attachmentEnd);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = dark;
  ctx.stroke();
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = light;
  ctx.stroke();
  if (ornament) {
    if (palm) ctx.scale(side || 1, 1);
    paintOrnament(ctx, ornament, 0, center, w, h, item.inset ?? item.metal, item.accent, false, 0, surface);
    return;
  }
  ctx.beginPath();
  if (item.pendantShape === 'link') {
    ctx.ellipse(0, center, w / 2 - 0.8, h / 2 - 0.8, 0, 0, Math.PI * 2);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = gradient(ctx, top, h, item.metal, surface);
    ctx.stroke();
  } else if (item.pendantShape === 'pair') {
    ctx.moveTo(-w * 0.09, top + 0.3);
    ctx.quadraticCurveTo(-w * 0.41, center, -w * 0.23, top + h * 0.84);
    ctx.moveTo(w * 0.05, top + 0.3);
    ctx.quadraticCurveTo(w * 0.38, center, w * 0.28, top + h * 0.94);
    ctx.lineWidth = w * 0.23;
    ctx.strokeStyle = dark;
    ctx.stroke();
    ctx.lineWidth = w * 0.14;
    ctx.strokeStyle = gradient(ctx, top, h, item.metal, surface);
    ctx.stroke();
  } else if (item.pendantShape === 'dish') {
    ctx.moveTo(-w * 0.07, top);
    ctx.bezierCurveTo(w * 0.45, top - h * 0.07, w * 0.58, top + h * 0.36, w * 0.47, top + h * 0.64);
    ctx.bezierCurveTo(w * 0.3, top + h * 1.13, -w * 0.4, top + h * 1.08, -w * 0.49, top + h * 0.6);
    ctx.bezierCurveTo(-w * 0.56, top + h * 0.24, -w * 0.38, top + h * 0.03, -w * 0.07, top);
    ctx.closePath();
    const reflection = ctx.createRadialGradient(w * surface.lightX * .48, center + h * surface.lightY * .48, 0, 0, center, w * 0.61);
    reflection.addColorStop(0, dark);
    reflection.addColorStop(0.55, mid);
    reflection.addColorStop(0.85, light);
    reflection.addColorStop(1, mid);
    ctx.fillStyle = reflection;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = dark;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.save();
    ctx.clip();
    jewelGrain(ctx, surface, -w / 2, top, w, h);
    ctx.strokeStyle = light;
    ctx.lineWidth = 0.85;
    ctx.globalAlpha = 0.29;
    ctx.beginPath();
    ctx.moveTo(-w * 0.29, top + h * 0.27);
    ctx.quadraticCurveTo(-w * 0.19, top + h * 0.12, w * 0.11, top + h * 0.18);
    ctx.moveTo(w * 0.25, top + h * 0.33);
    ctx.quadraticCurveTo(w * 0.45, center, w * 0.31, top + h * 0.71);
    ctx.moveTo(-w * 0.34, top + h * 0.57);
    ctx.quadraticCurveTo(-w * 0.25, top + h * 0.85, w * 0.04, top + h * 0.86);
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.ellipse(0, center, w / 2, h / 2, -0.08, 0, Math.PI * 2);
    ctx.fillStyle = dark;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.ellipse(0, center - 0.3, w / 2 - 0.85, h / 2 - 0.85, -0.08, 0, Math.PI * 2);
    const face = ctx.createLinearGradient(-w / 2, top, w / 2, top + h);
    face.addColorStop(0, light);
    face.addColorStop(.42 + (surface.lightX + .31) * .43, mid);
    face.addColorStop(1, dark);
    ctx.fillStyle = face;
    ctx.fill();
    ctx.save();
    ctx.clip();
    jewelGrain(ctx, surface, -w / 2, top, w, h);
    ctx.strokeStyle = light;
    ctx.lineWidth = 0.55;
    ctx.globalAlpha = 0.18;
    ctx.beginPath();
    for (let row = 1; row <= 5; row++) {
      const y = top + row * h / 6;
      ctx.moveTo(-w / 2, y + 1.2);
      ctx.lineTo(w / 2, y - 2);
    }
    ctx.stroke();
    ctx.restore();
  }
}

function shadeLobeContact(ctx, mount, project, x, y, radius) {
  ctx.save();
  trace(ctx, mount.silhouette.map(point => pixel(project(uv(point)))));
  ctx.closePath();
  ctx.clip();
  const shade = ctx.createRadialGradient(x, y + 1, 0, x, y + 1, radius);
  shade.addColorStop(0, 'rgba(30, 15, 7, 0.38)');
  shade.addColorStop(1, 'rgba(30, 15, 7, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(x - radius, y + 1 - radius, radius * 2, radius * 2);
  ctx.restore();
}

export function earringOrientation(item, mount, pose) {
  const side = Math.sign(mount.angle);
  const turn = item.shape === 'drop' ? side * 12 : mount.angle + side * (item.turn ?? 0);
  // A pendant hangs freely. A hoop can also pivot, within the limits of
  // its clasp. A stud stays on the lobe's surface and inherits the full pose.
  const rollFollow = item.shape === 'drop' ? 0.18 : item.shape === 'hoop' ? 0.55 : 1;
  const pitchFollow = item.shape === 'drop' ? 0.25 : item.shape === 'hoop' ? 0.62 : 1;
  return {yaw: (pose.yaw ?? 0) + turn, pitch: (pose.pitch ?? 0) * pitchFollow, roll: (pose.roll ?? 0) * rollFollow};
}

function drawEarring(ctx, item, mount, pose, project, contact, surface) {
  const [x, y] = pixel(project(uv(mount.lobe)));
  const view = camera(earringOrientation(item, mount, pose));
  const projectOffset = offset => {
    const [dx, dy] = view(offset);
    return [x + dx, y + dy];
  };
  ctx.save();
  if (item.shape === 'hoop') drawHoop(ctx, item, mount, project, projectOffset, contact, surface);
  else {
    if (contact) shadeLobeContact(ctx, mount, project, x, y, item.shape === 'stud' ? item.diameter * 0.7 : 3.8);
    if (item.shape === 'drop') drawDrop(ctx, item, projectOffset, Math.sign(mount.angle), surface);
    else drawStud(ctx, item, projectOffset, surface);
  }
  ctx.restore();
}

function drawChain(ctx, points, item, front, surface) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  trace(ctx, points);
  ctx.strokeStyle = item.metal[0];
  ctx.lineWidth = item.thickness;
  if (front) {
    ctx.shadowColor = 'rgba(35, 17, 8, 0.38)';
    ctx.shadowBlur = 1.6;
    ctx.shadowOffsetY = 1.3;
  }
  if (item.chain === 'links' || item.chain === 'beaded') {
    ctx.lineWidth *= item.chain === 'links' ? 0.46 : 0.24;
    ctx.stroke();
    drawChainLinks(ctx, points, item, front, surface);
    ctx.restore();
    return;
  }
  ctx.stroke();
  if (item.design === 'velvet-garnet') {
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = item.thickness * 0.79;
    ctx.strokeStyle = item.metal[1];
    ctx.stroke();
    if (front) {
      trace(ctx, points.map(([x, y]) => [x, y - item.thickness * 0.23]));
      ctx.lineWidth = item.thickness * 0.26;
      ctx.strokeStyle = item.metal[2] + '75';
      ctx.stroke();
      if (surface.tile) {
        const edge = direction => points.map(([x, y], index) => {
          const [ax, ay] = points[Math.max(0, index - 1)];
          const [bx, by] = points[Math.min(points.length - 1, index + 1)];
          const scale = direction * item.thickness * .38 / (Math.hypot(bx - ax, by - ay) || 1);
          return [x - (by - ay) * scale, y + (bx - ax) * scale];
        });
        trace(ctx, [...edge(-1), ...edge(1).reverse()]);
        ctx.closePath();
        const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
        const x = Math.min(...xs) - item.thickness, y = Math.min(...ys) - item.thickness;
        grainInPath(ctx, surface, x, y, Math.max(...xs) - x + item.thickness, Math.max(...ys) - y + item.thickness);
      }
    }
    ctx.restore();
    return;
  }
  if (item.bandFinish === 'gold-rope') {
    if (front) drawTwist(ctx, points, item, surface);
    ctx.restore();
    return;
  }
  if (item.chain === 'cord') {
    ctx.strokeStyle = item.metal[1];
    ctx.lineWidth *= 0.42;
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.lineWidth = item.thickness * 0.53;
  if (front) {
    // The metal keeps its base color as the chain turns out of the light.
    // Fade only the glints so there is no visible seam at the return.
    trace(ctx, points.map(([x, y]) => [x, y - 0.25]));
    ctx.shadowColor = 'transparent';
    ctx.setLineDash(['flat', 'torque', 'band'].includes(item.chain) ? [] : [1.15, 2.0, .8, 2.8]);
    for (const [color, phase] of [[item.metal[1], 0], [item.metal[2], 1.8]]) {
      const glint = ctx.createLinearGradient(...points[0], ...points.at(-1));
      glint.addColorStop(0, color + '00');
      glint.addColorStop(0.13, color + '20');
      const shift = (surface.lightX + .31) * .33;
      glint.addColorStop(.31 + shift, color);
      glint.addColorStop(.69 + shift, color);
      glint.addColorStop(0.87, color + '20');
      glint.addColorStop(1, color + '00');
      ctx.strokeStyle = glint;
      ctx.lineDashOffset = phase;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawTwist(ctx, points, item, surface) {
  ctx.shadowColor = 'transparent';
  const width = item.thickness;
  ctx.strokeStyle = item.metal[1];
  ctx.lineWidth = width * .83;
  ctx.stroke();
  const step = width * .53;
  let distance = step / 2;
  for (let index = 1; index < points.length; index++) {
    const [x, y] = points[index - 1];
    const dx = points[index][0] - x, dy = points[index][1] - y;
    const span = Math.hypot(dx, dy);
    for (; distance < span; distance += step) {
      ctx.save();
      ctx.translate(x + dx * distance / span, y + dy * distance / span);
      ctx.rotate(Math.atan2(dy, dx));
      ctx.beginPath();
      ctx.moveTo(-width * .23, -width * .35);
      ctx.quadraticCurveTo(-width * .19, width * .11, width * .23, width * .36);
      ctx.lineWidth = width * .18;
      ctx.strokeStyle = item.metal[0];
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-width * .10, -width * .35);
      ctx.quadraticCurveTo(-width * .06, width * .08, width * .34, width * .32);
      ctx.lineWidth = width * .16;
      ctx.strokeStyle = gradient(ctx, -width * .38, width * .78, item.metal, surface);
      ctx.stroke();
      ctx.restore();
    }
    distance -= span;
  }
}

function drawChainLinks(ctx, points, item, front, surface) {
  const beaded = item.chain === 'beaded';
  const step = (beaded ? 1.24 : 2.0) * item.thickness;
  let indexInChain = 0;
  let distance = step / 2;
  for (let index = 1; index < points.length; index++) {
    const [x, y] = points[index - 1];
    const [dx, dy] = [points[index][0] - x, points[index][1] - y];
    const span = Math.hypot(dx, dy);
    for (; distance < span; distance += step) {
      ctx.save();
      ctx.translate(x + dx * distance / span, y + dy * distance / span);
      ctx.rotate(Math.atan2(dy, dx));
      const edge = Math.min(index / 15, (points.length - index) / 15, 1);
      if (beaded) {
        const colors = front && edge > 0.35 ? (item.inset ?? item.metal) : item.metal;
        const size = [1, 0.88, 1.08][indexInChain % 3] * item.thickness;
        fillPearl(ctx, 0, 0, size * 0.59, size * 0.46, colors, surface);
      } else {
        const height = item.thickness * (indexInChain % 2 ? 0.68 : 1);
        ctx.beginPath();
        ctx.roundRect(-step * 0.53, -height / 2, step * 1.06, height, height * 0.27);
        ctx.lineWidth = Math.max(0.65, item.thickness * 0.29);
        ctx.strokeStyle = item.metal[0];
        ctx.stroke();
        if (front) {
          ctx.shadowColor = 'transparent';
          ctx.globalAlpha *= (.34 + .5 * edge) * (1 - .3 * surface.roughness);
          ctx.beginPath();
          ctx.moveTo(-step * 0.3, -height * 0.49);
          ctx.lineTo(step * 0.34, -height * 0.49);
          ctx.lineWidth *= 0.75;
          ctx.strokeStyle = item.metal[indexInChain % 2 ? 1 : 2];
          ctx.stroke();
        }
      }
      ctx.restore();
      indexInChain++;
    }
    distance -= span;
  }
}

function necklaceArcs(item, mounts, pose, project, dropRatio, {includeRear, upper = false, garmentFit}) {
  const [[left, yLeft], [right, yRight]] = mounts.sides;
  const width = right - left;
  const drop = width * dropRatio;
  const rotate = camera(pose, 0.45);
  const rigid = item.chain === 'band' || item.chain === 'torque';
  const weight = item.pendant && !['beads', 'links'].includes(item.ornament) ? Math.min(9, item.pendant[0] * item.pendant[1] / 68) : 0;
  const load = Math.sin(Math.PI * (item.offset ?? 0));
  const drift = Math.max(-0.14, Math.min(0.14,
    ((left + right) / 2 - 384) / width * 0.48 + (pose.yaw ?? 0) * 0.0026 + (pose.roll ?? 0) * 0.006));
  const drapeOffset = item.design === 'champagne-drape' ? (upper ? 0.13 : -0.24) : 0;
  const catenary = Math.cosh(1.65);
  const vEdge = Math.hypot(1, 0.08);
  const point = angle => {
    const across = Math.sin(angle);
    const horizontal = (1 + across) / 2;
    const depth = Math.cos(angle);
    // The front follows the deformed cervical surface. The return travels
    // around the same sides and across the nape on a separate render layer.
    let rise;
    if (depth >= 0 && Math.abs(angle) < Math.PI / 2) {
      const contact = depth * (0.75 + 0.25 * depth);
      if (rigid) rise = drop * contact;
      else {
        // Let the sides follow the neck and let the free span sag under
        // gravity. A pendant pulls locally without moving either neck anchor.
        const freeX = across - (drift + drapeOffset) * depth ** 2;
        const free = item.drape === 'v'
          ? (vEdge - Math.hypot(freeX, 0.08)) / (vEdge - 0.08)
          : (catenary - Math.cosh(1.65 * freeX)) / (catenary - 1);
        const pull = Math.max(0, 1 - Math.abs(across - load) / 0.67);
        rise = drop * (contact * 0.31 + free * 0.69) + weight * pull ** 2 * depth ** 2;
      }
    } else rise = drop * (0.64 * depth + 0.5 * depth ** 2);
    const inset = (mounts.rearInset ?? 1.12) * Math.max(0, -rise);
    let chartX = left + width * horizontal - across * inset;
    let chartY = yLeft * (1 - horizontal) + yRight * horizontal + rise;
    if (garmentFit) {
      // Taper the contact adjustment to zero at the chest and nape.
      const side = across < 0 ? 0 : 2;
      const weight = across ** 2;
      chartX += weight * garmentFit[side];
      chartY += weight * garmentFit[side + 1];
    }
    const [x, y] = project([chartX, chartY]);
    const [dx, dy] = rotate([0, 0, Math.min(0, depth) * 2 * mounts.depth]);
    return [x + dx, y + dy];
  };
  const arc = start => Array.from({length: 81}, (_, i) => point(start + i * Math.PI / 80));
  return [arc(-Math.PI / 2), includeRear ? arc(Math.PI / 2) : null];
}

function portraitDrop(item, {sides: [[left, yLeft], [right, yRight]]}, height) {
  const ornament = item.pendant?.[1] ?? (item.design === 'copper-plates' ? 28 : 0);
  const available = height - Math.max(yLeft, yRight) - ornament - 23;
  return Math.min(item.drop, Math.max(0.04, available / (right - left)));
}

function pendantIndex(front, item) {
  return Math.round((front.length - 1) * (0.5 + (item.offset ?? 0)));
}

function necklaceRect(arc, otherArcs, item, front, [width, height], previous) {
  const pendant = front ? item.pendant ?? (item.design === 'copper-plates' ? [22, 28] : null) : null;
  const [w, h] = pendant ?? [0, 0];
  const [px, py] = arc[front ? pendantIndex(arc, item) : 0];
  const margin = 8 + item.thickness + Math.max(w, h) * 0.16;
  let left = px - w / 2, right = px + w / 2, top = py - h / 2, bottom = py + h + (h ? 3 : 0);
  for (const points of [arc, ...otherArcs]) {
    for (const [x, y] of points) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  const x0 = Math.max(0, Math.floor(left - margin));
  const y0 = Math.max(0, Math.floor(top - margin));
  const x1 = Math.min(width, Math.ceil(right + margin));
  const y1 = Math.min(height, Math.ceil(bottom + margin));
  // Round up with room for movement, and only grow while this piece is worn.
  // This keeps the upload small without reallocating as the neck moves.
  const patchWidth = Math.min(width, Math.max(previous?.[2] ?? 0, 64, Math.ceil((x1 - x0 + 8) / 64) * 64));
  const patchHeight = Math.min(height, Math.max(previous?.[3] ?? 0, 32, Math.ceil((y1 - y0 + 8) / 32) * 32));
  return [Math.min(x0, width - patchWidth), Math.min(y0, height - patchHeight), patchWidth, patchHeight];
}

function beginNeckPlate(ctx, [x, y, w, h]) {
  const height = ctx.canvas.height;
  ctx.clearRect(0, 0, w, height);
  ctx.save();
  if (h < height) {
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
  }
  ctx.translate(-x, -y);
}

const plateSizes = [[13, 12], [16, 17], [19, 23], [22, 28], [19, 23], [16, 17], [13, 12]];

function faceNeckSurface(ctx, tangent, pose) {
  const view = camera({yaw: (pose.yaw ?? 0) * .72, pitch: (pose.pitch ?? 0) * .62});
  ctx.rotate(tangent);
  ctx.transform(...view([1, 0, 0]), ...view([0, 1, 0]), 0, 0);
}

function pendantOrientation(pose, tangent, offset = 0) {
  // The attachment follows the chain. A free pendant can turn and tilt
  // toward the chest while gravity keeps most of its length vertical.
  return {
    yaw: (pose.yaw ?? 0) * .9 + 11 + offset * 56,
    pitch: 9 + (pose.pitch ?? 0) * .55,
    roll: -4 + (pose.roll ?? 0) * .38 + (pose.yaw ?? 0) * .29 +
      Math.max(-7, Math.min(7, tangent / rad * .21)),
  };
}

function drawCopperPlates(ctx, item, front, pose, surface) {
  const center = Math.round((front.length - 1) / 2);
  const incidence = Math.sin((pose.yaw ?? 0) * rad);
  for (const [index, [width, height]] of plateSizes.entries()) {
    const at = center + (index - 3) * 4;
    const [x, y] = front[at];
    const [ax, ay] = front[at - 1], [bx, by] = front[at + 1];
    ctx.save();
    ctx.translate(x, y);
    faceNeckSurface(ctx, Math.atan2(by - ay, bx - ax) * .55, pose);
    ctx.shadowColor = 'rgba(48, 21, 12, 0.30)';
    ctx.shadowBlur = 1.5;
    ctx.shadowOffsetY = 1.5;
    paintOrnament(ctx, 'copper-plate', 0, height * 0.4, width, height,
      item.metal, item.accent, false, incidence + (index % 3 - 1) * .15, surface);
    ctx.restore();
  }
}

function drawCobaltLariat(ctx, item, surface) {
  const [width, length] = item.pendant;
  const blade = 16, chainEnd = length - blade + 1;
  drawChain(ctx, [[0, 0], [0, chainEnd]], item, true, surface);
  paintOrnament(ctx, 'cobalt-blade', 0, chainEnd + blade / 2 - 1, width, blade, item.metal, undefined, false, 0, surface);
  paintOrnament(ctx, 'cobalt-blade', 0, chainEnd + blade / 2 - 1,
    width * 0.74, blade * 0.79, item.inset, item.accent, false, 0, surface);
}

function drawNecklace(ctx, back, item, front, rear, upper, pose, surface) {
  if (upper) {
    const upperChain = item.design === 'champagne-drape' ? {...item, thickness: item.thickness * 0.72} : item;
    drawChain(ctx, upper[0], upperChain, true, surface);
    if (back) drawChain(back, upper[1], upperChain, false, surface);
  }
  if (back) drawChain(back, rear, item, false, surface);
  if (item.chain === 'torque') {
    const left = front.slice(0, 37);
    const right = front.slice(44);
    drawChain(ctx, left, item, true, surface);
    drawChain(ctx, right, item, true, surface);
    for (const [index, [x, y]] of [left.at(-1), right[0]].entries()) {
      const width = item.thickness * (index ? .8 : .9);
      fillPearl(ctx, x, y, width, item.thickness * .72, item.metal, surface);
      if (item.bandFinish === 'pearl-torque') fillPearl(ctx, x, y - .2, width * .76, item.thickness * .56, item.inset, surface);
    }
    return;
  }
  drawChain(ctx, front, item, true, surface);
  if (item.design === 'copper-plates') drawCopperPlates(ctx, item, front, pose, surface);
  if (item.pendantShape === 'none') return;
  const center = pendantIndex(front, item);
  const [x, y] = front[center];
  const [w, h] = item.pendant;
  ctx.save();
  ctx.setLineDash([]);
  ctx.translate(x, y);
  const [ax, ay] = front[Math.max(0, center - 1)];
  const [bx, by] = front[Math.min(front.length - 1, center + 1)];
  const tangent = Math.atan2(by - ay, bx - ax);
  if (item.design === 'velvet-garnet') {
    faceNeckSurface(ctx, tangent, pose);
    const gold = ['#43362b', '#9e8058', '#dac092'];
    paintOrnament(ctx, 'garnet', 0, 0, w, h, gold);
    paintOrnament(ctx, 'garnet', 0, 0, w - 3.4, h - 2.8, item.inset, item.accent, false, 0, {...surface, roughness: .24, tile: undefined});
    ctx.restore();
    return;
  }
  const ornament = item.relief ?? item.ornament;
  if (item.ornament === 'beads' || item.ornament === 'links') {
    faceNeckSurface(ctx, tangent, pose);
    paintOrnament(ctx, ornament, 0, 0, w, h, item.inset ?? item.metal, item.accent, false, 0, surface);
    ctx.restore();
    return;
  }
  const orientation = pendantOrientation(pose, tangent, item.offset);
  const view = camera(orientation);
  ctx.transform(...view([1, 0, 0]), ...view([0, 1, 0]), 0, 0);
  if (item.design === 'cobalt-lariat') {
    drawCobaltLariat(ctx, item, surface);
    ctx.restore();
    return;
  }
  ctx.beginPath();
  const bailHeight = item.ornament ? Math.max(2.3, (3 + h * 0.14) / 2 + 0.5) : 2.3;
  ctx.ellipse(0, bailHeight - 1, 1.35, bailHeight, -0.12, 0, Math.PI * 2);
  ctx.lineWidth = 1.45;
  ctx.strokeStyle = item.metal[0];
  ctx.stroke();
  ctx.lineWidth = 0.72;
  ctx.strokeStyle = item.metal[1];
  ctx.stroke();
  ctx.shadowColor = 'rgba(35, 17, 8, 0.44)';
  ctx.shadowBlur = 2.2;
  ctx.shadowOffsetY = 1.4;
  ctx.beginPath();
  if (item.ornament) {
    const colors = item.inset ?? item.metal;
    const edge = Math.sin(orientation.yaw * rad);
    paintOrnament(ctx, ornament, -edge * 1.5, 3.8 + h / 2, w, h, item.metal, undefined, true);
    ctx.shadowColor = 'transparent';
    paintOrnament(ctx, ornament, 0, 3 + h / 2, w, h, colors, item.accent, false, edge, surface);
  } else if (item.pendantShape === 'pearl') {
    fillPearl(ctx, 0, 3 + h / 2, w / 2, h / 2, item.metal, surface);
  } else if (item.pendantShape === 'ring') {
    const stroke = Math.min(w, h) * 0.19;
    ctx.ellipse(0, 3 + h / 2, (w - stroke) / 2, (h - stroke) / 2, 0, 0, Math.PI * 2);
    ctx.lineWidth = stroke;
    ctx.strokeStyle = item.metal[0];
    ctx.stroke();
    ctx.lineWidth = stroke * 0.56;
    ctx.strokeStyle = gradient(ctx, 3, h, item.metal, surface);
    ctx.stroke();
  } else if (item.pendantShape === 'oval') {
    const center = 3 + h / 2;
    ctx.ellipse(0, center, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = item.metal[0];
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.ellipse(0, center - 0.35, w / 2 - 0.7, h / 2 - 0.7, 0, 0, Math.PI * 2);
    ctx.fillStyle = gradient(ctx, 3, h, item.metal, surface);
    ctx.fill();
    grainInPath(ctx, surface, -w / 2, 3, w, h);
  } else {
    ctx.moveTo(0, 3.1);
    ctx.bezierCurveTo(-w * 0.17, 4.1, -w * 0.64, h * 0.7, -w * 0.47, h);
    ctx.bezierCurveTo(-w * 0.32, h + 4, w * 0.33, h + 4, w * 0.47, h);
    ctx.bezierCurveTo(w * 0.64, h * 0.7, w * 0.17, 4.1, 0, 3.1);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, 3, h + 1, item.metal, surface);
    ctx.fill();
    grainInPath(ctx, surface, -w / 2, 3, w, h);
  }
  ctx.restore();
}

/** Paint coverage and contact shadows in the body's native pixel chart.
 * The body compositor applies the real garment alpha to the result. */
export function createJewelLayer({mounts, projectHead, selection, onMaterialReady}) {
  let canvas, ctx, back, backCtx, ears, earCtx, lastNecklace, neckRect, rearNeckRect;
  return ({size, pose, projectNeck, garmentId, photographicEarOcclusion = false, photographicNeckOcclusion = false,
    splitNeckPlates = false, portraitOnly = false, projectEarHair: projectHair = projectHead}) => {
    const {earrings, necklace, hair} = selection();
    if (necklace !== lastNecklace) {
      neckRect = undefined;
      rearNeckRect = undefined;
      lastNecklace = necklace;
    }
    if (!earrings && !necklace) return null;
    const earPatches = [null, null];
    const earMounts = earrings ? mounts.ears[hair] ?? [] : [];
    const earHairMask = photographicEarOcclusion && earMounts.some(mount => mount?.foreground);
    if (earMounts.some(Boolean)) {
      const height = earHairMask ? 2 * EAR_PATCH_SIZE : EAR_PATCH_SIZE;
      if (!ears || ears.height !== height) {
        ears = new OffscreenCanvas(2 * EAR_PATCH_SIZE, height);
        earCtx = ears.getContext('2d');
      }
      earCtx.clearRect(0, 0, ears.width, ears.height);
      const surface = jewelSurface(earrings, pose, onMaterialReady);
      for (const [index, mount] of earMounts.entries()) {
        if (!mount) continue;
        const side = Math.sign(mount.angle);
        const farYaw = side * (pose.yaw ?? 0);
        let opacity = 1;
        if (mount.farSideFade) {
          const [start, end] = mount.farSideFade;
          if (farYaw >= end) continue;
          const fade = Math.max(0, (farYaw - start) / (end - start));
          opacity = 1 - fade * fade * (3 - 2 * fade);
        }
        // A hoop can reach the cheek even when the lobe faces the camera.
        // Keep its coverage consistent through the neutral pose.
        const hoop = earrings.shape === 'hoop';
        const hasContour = hoop || Boolean(earrings.ornament);
        const away = farYaw > 0;
        const [x, y] = pixel(projectHead(uv(mount.lobe)));
        const originX = Math.floor(x) - EAR_PATCH_SIZE / 2;
        const originY = Math.floor(y) - EAR_PATCH_SIZE / 4;
        const patchX = index * EAR_PATCH_SIZE;
        const cheekSide = hasContour || away ? side : 0;
        earPatches[index] = [originX, originY, cheekSide, x];
        const projectPatch = (project, row = 0) => point => {
          const [u, v] = project(point);
          return [u + (patchX - originX) / 768, v + (row - originY) / 768];
        };
        const projectEar = projectPatch(projectHead);
        earCtx.save();
        clipEarPatch(earCtx, patchX, 0);
        drawEarring(earCtx, earrings, mount, pose, projectEar, hasContour || !away, surface);
        // The cheek is opaque even in shadow. Erase its calibrated area
        // before the compositor resolves transmission through hair fibres.
        if (mount.cheek) eraseCoverage(earCtx, mount.cheek, projectEar);
        if (!earHairMask) eraseCoverage(earCtx, mount.foreground, projectEar);
        if (opacity < 1) {
          // Fade the complete metal and contact shadow together as the lobe goes out of view.
          earCtx.globalCompositeOperation = 'destination-out';
          earCtx.globalAlpha = 1 - opacity;
          earCtx.fillRect(patchX, 0, EAR_PATCH_SIZE, EAR_PATCH_SIZE);
        }
        earCtx.restore();
        if (earHairMask && mount.foreground) {
          earCtx.save();
          clipEarPatch(earCtx, patchX, EAR_PATCH_SIZE);
          const projectForeground = projectPatch(projectHair, EAR_PATCH_SIZE);
          // Red limits the photograph key. Green carries traced fibres whose
          // highlights cannot be separated from skin by colour alone.
          paintCoverage(earCtx, mount.foreground, projectForeground, 'source-over', {color: '#ff0000'});
          for (const strand of mount.strands ?? []) {
            paintCoverage(earCtx, strand, projectForeground, 'lighter', {color: '#00ff00', keepPixelWidth: true});
          }
          earCtx.restore();
        }
      }
    }
    const hasBack = necklace && mounts.neck;
    const bareNeckMasks = hasBack && !portraitOnly && !garmentId ? mounts.neck.bareForeground?.[hair] : undefined;
    const calibratedNeckMasks = bareNeckMasks ?? (hasBack ? mounts.neck.foreground?.[hair] : undefined);
    const neckMasks = calibratedNeckMasks ?? [];
    // An authored empty mask means there is no foreground lock. In that
    // case the photographic fallback must not interpret neck shadow as hair.
    const neckHairMasked = calibratedNeckMasks?.length === 0 || neckMasks.length >= 2;
    const neckHairMask = photographicNeckOcclusion && neckMasks.length > 0;
    if (hasBack) {
      const drop = portraitOnly ? portraitDrop(necklace, mounts.neck, size[1]) : necklace.drop;
      const {garments} = mounts.neck;
      const garmentFit = garmentId && garments && Object.hasOwn(garments, garmentId) ? garments[garmentId] : undefined;
      const options = {includeRear: !portraitOnly, garmentFit};
      const [front, rear] = necklaceArcs(necklace, mounts.neck, pose, projectNeck, drop, options);
      const upper = necklace.chain === 'strands'
        ? necklaceArcs(necklace, mounts.neck, pose, projectNeck, drop * 0.63, {...options, upper: true})
        : null;
      const frontArcs = splitNeckPlates || portraitOnly ? (upper ? [upper[0]] : []) : [rear, ...(upper ?? [])];
      neckRect = necklaceRect(front, frontArcs, necklace, true, size, neckRect);
      rearNeckRect = portraitOnly ? undefined : splitNeckPlates
        ? necklaceRect(rear, upper ? [upper[1]] : [], necklace, false, size, rearNeckRect) : neckRect;
      const [x, y, w, h] = neckRect;
      const height = neckHairMask ? 2 * h : h;
      if (!canvas || canvas.width !== w || canvas.height !== height) {
        canvas = new OffscreenCanvas(w, height);
        ctx = canvas.getContext('2d');
      }
      if (rearNeckRect) {
        const [, , rearWidth, rearHeight] = rearNeckRect;
        if (!back || back.width !== rearWidth || back.height !== rearHeight) {
          back = new OffscreenCanvas(rearWidth, rearHeight);
          backCtx = back.getContext('2d');
        }
        beginNeckPlate(backCtx, rearNeckRect);
      }
      beginNeckPlate(ctx, neckRect);
      drawNecklace(ctx, rearNeckRect ? backCtx : null, necklace, front, rear, upper, pose, jewelSurface(necklace, pose, onMaterialReady));
      if (!neckHairMask) {
        for (const polygon of neckMasks) eraseCoverage(ctx, polygon, projectHead);
      }
      ctx.restore();
      if (rearNeckRect) backCtx.restore();
      if (neckHairMask) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, h, w, h);
        ctx.clip();
        // Bare shoulder edges follow the same deformed surface as the chain.
        const projectForeground = point => {
          const [u, v] = bareNeckMasks ? uv(projectNeck(pixel(point))) : projectHair(point);
          return [u - x / 768, v + (h - y) / 768];
        };
        for (const polygon of neckMasks) paintCoverage(ctx, polygon, projectForeground, 'source-over', {feather: 1.4});
        ctx.restore();
      }
    }
    const hasEars = earPatches.some(Boolean);
    return hasBack || hasEars ? {front: hasBack ? canvas : null, back: hasBack && rearNeckRect ? back : null, neckRect, rearNeckRect,
      neckHairMasked, neckHairMask, ears: hasEars ? ears : null, earPatches, earHairMask} : null;
  };
}
