import {jewelGrain} from './jewel-materials.mjs';

const hairForms = {
  comb: ['M-12-4Q-2-11 12-6L12-2 10 3 8 3 8-1 6 0 5 4 3 5 3 1 1 2 0 6-2 6-2 2-4 2-5 5-7 5-7 1-9 1-10 4-12 3Z',
    'M-11-5Q0-9 11-5'],
  'cobalt-barrette': ['M-12-5H9L12-1 9 5H-12L-10 0ZM-7-1H7V1H-7Z', 'M-9-3H7'],
  'deco-slide': ['M-12 0-8-9H8L12 0 8 9H-8ZM-9 0-6 4-7 0-6-4ZM9 0 6-4 7 0 6 4Z',
    'M-5-6H5L7 0 5 6H-5L-7 0Z'],
  'crescent-pin': ['M-9-9Q1-16 9-7Q3-10-2-4Q-6 1-2 6Q3 11 9 6Q5 12-2 12Q-12 11-12 1Q-13-5-9-9Z',
    'M-8-6Q-13 2-7 9M-4-10Q-1-11 2-10'],
  'ginkgo-clip': ['M-11-3Q-12-7-9-8Q-7-11-4-10Q-1-13 2-10Q7-11 8-8Q12-7 12-3Q7 2 0 4L-5 11-7 10-3 4Q-7 3-11-3Z',
    'M-4 5Q2 0 8-5M-4 5Q-1 0 3-9M-4 5Q-5-1-3-9M-4 5Q-9-1-9-6M-4 5Q4 3 10-2'],
  'amber-prongs': ['M-10-7Q-12-11-8-12Q-3-12-2-7Q1-11 5-9Q8-7 7-4L12 0V2L4-1 2 2 10 8 9 10-3 4-6 6Q-11 2-9-4Z'],
  'laurel-slide': ['M-12 6Q-8 2-5-2Q-11 0-10-7Q-5-9-3-3Q-3-12 4-12Q6-6 1-2Q7-7 12-3Q9 4 3 2Q7 3 6 8Q1 10-3 4L-11 9Z',
    'M-9 6Q0 0 2-8M-5-3-8-6M0 1 9-2M-1 3 4 6'],
  'garnet-grip': ['M-12-6Q-8-12 0-11Q10-11 12-5L11 4 7 4 6 9 3 9 2 5-1 5-2 10-5 10-5 4-8 5-9 8-11 7Z',
    'M0-8Q4-8 6-4L6 1 2 4H-2L-6 1V-4Z'],
  'nacre-flower': ['M0-3Q-7-13-2-12Q3-14 4-7Q10-13 11-7Q13-3 7 0Q14 4 10 8Q6 12 2 6Q0 13-5 11Q-10 10-6 3Q-14 4-12-1Q-11-7-4-4Z',
    'M-2-10 0 0 8-7M0 0 9 6M0 0-4 8M0 0-9-1'],
  'pearl-pins': ['M-12-4Q-12-9-8-9Q-4-9-4-5L11-1V1L-5-2Q-9 0-12-4ZM-9 6Q-9 2-5 2Q-2 2-1 5L10 8V10L-2 7Q-4 11-8 9Z'],
  'jade-pin': ['M-12-3-10-8 7-7 12-2 10 4-9 7ZM-8-2-6 3 7 1 8-2 5-4-6-4Z',
    'M-10-4-8-6 7-5 10-2M-8 5 8 3'],
  'lacquer-clasp': ['M-11-8-7-12 9-10 12-5 10 10 4 12-11 8Z',
    'M-8-6-5-9 7-7 9-4 7 7 3 9-8 6Z'],
};

// Outlines and optional inlays use the same centred 24 × 24 chart.
// Inner contours leave real openings in the ornament.
const forms = {
  bar: ['M-11 1Q-7-6 10-4L12 0Q1 4-10 5Z', 'M-10 1Q1-3 10-2'],
  capsule: ['M-7-11H7Q10-11 10-8V8Q10 11 7 11H-7Q-10 11-10 8V-8Q-10-11-7-11Z', 'M-6-8H5V-6H-6Z'],
  tile: ['M-10-12L10-11 12 8 8 12-11 10-12-8Z', 'M-7-8L8-8 9 8-8 7Z'],
  drop: ['M0-12C3-6 11-1 11 4A11 8 0 0 1-11 4C-11-1-3-6 0-12Z'],
  trapezoid: ['M-7-11H7L12 10H-12ZM-4-7L-7 6H7L4-7Z'],
  fold: ['M-11-9L1-12 11-7 5 12-9 6Z', 'M1-12L11-7 5 12 0 1Z'],
  facet: ['M-10-7L-3-12 7-10 12-1 7 9-4 12-12 4Z', 'M-3-12L7-10 12-1 1-3-4 12-12 4Z'],
  crescent: ['M-8-11C-17-4-12 12 0 12C6 12 10 7 11 2C6 6 1 6-2 2C-5-2-5-7-2-12Z'],
  frame: ['M-11-10H11V10H-11Z', 'M-7-7H7V7H-7Z'],
  arc: ['M7-10C-4-16-13-6-12 3C-11 10-1 14 7 8L4 4C-2 8-7 5-7 1C-7-4-1-8 4-5Z', 'M-9 1C-9 6-3 9 2 7'],
  rails: ['M-11-9L8-12 9-5-10-2ZM-6 3L12 0 12 7-5 11Z'],
  links: ['M-12-8H-3V8H-12ZM-4-3H-10V3H-4ZM-4-10H5V7H-4ZM-2-6H3V3H-2ZM4-8H12V8H4ZM6-4H10V4H6Z'],
  groove: ['M0-12A12 12 0 1 1 0 12A12 12 0 1 1 0-12ZM0-4A4 4 0 1 1 0 4A4 4 0 1 1 0-4Z', 'M-7 5A8 8 0 1 1 6 5'],
  half: ['M-12-4Q0-7 12-4C12 13-12 13-12-4Z'],
  doublet: ['M0-12C7-12 9-8 8-4C7 1-3 2-7-2C-11-8-6-12 0-12ZM1 1C6 0 11 2 11 6C12 11 6 13 0 12C-7 12-10 9-9 5C-8 1-3 1 1 1Z', 'M-4 5Q2 1 8 5'],
  medallion: ['M0-12A12 12 0 1 1 0 12A12 12 0 1 1 0-12Z', 'M0-8A8 8 0 1 1 0 8A8 8 0 1 1 0-8Z'],
  star: ['M0-12L3.4-4.5 11.4-3.7 5.5 1.8 7.1 9.7 0 5.6-7.1 9.7-5.5 1.8-11.4-3.7-3.4-4.5ZM0-6L1.8-2.3 5.8-1.9 2.8 1 3.6 4.9 0 2.8-3.6 4.9-2.8 1-5.8-1.9-1.8-2.3Z'],
  pin: ['M5-12C14-11 15-2 8 4L-4 11C-13 16-17 5-9 0L4-9ZM5-8L-7 3C-12 7-9 11-5 8L6 1C11-3 10-8 5-8Z', 'M-9-1L-4 4-8 7-13 2Z'],
  rivet: ['M0-12A12 12 0 1 1 0 12A12 12 0 1 1 0-12Z', 'M-5-4L0-7 5-4V4L0 7-5 4Z'],
  hex: ['M-6-11H6L12 0 6 11H-6L-12 0ZM-3-6L-7 0-3 6H3L7 0 3-6Z'],
  angle: ['M-12 7L-10-6 2-12 11-7 8-3 1-7-5-3-7 8Z', 'M2-12L11-7 8-3 1-7Z'],
  point: ['M-7-11H7L10-4 0 12-10-4Z', 'M-7-11L0 12 10-4 7-11Z'],
  perforated: ['M-12-8H12V8H-12ZM-7-2A2 2 0 1 0-7 2A2 2 0 1 0-7-2ZM0-2A2 2 0 1 0 0 2A2 2 0 1 0 0-2ZM7-2A2 2 0 1 0 7 2A2 2 0 1 0 7-2Z'],
  stripe: ['M-12-8L10-10 12 8-10 10Z', 'M-10 1L11-2 11 1-9 4Z'],
  garnet: ['M-12-5-9-10H9L12-5V5L9 10H-9L-12 5Z', 'M-8-5H8L10-2 7-3H-7L-10 2Z'],
  'copper-plate': ['M-9-10Q0-13 9-10L10 5 3 12-5 10-11 4Z',
    'M-7-6Q0-8 7-6M-7-2Q0-4 7-2M-6 2Q0 0 6 2M-4 6 4 5'],
  palm: ['M-2-12Q7-12 9-7L5-6 11-6Q12-3 11-1L5-1 11 1 10 4 4 3 8 7 5 10 2 6Q2 10-3 12L-4 7-7 9-9 6-5 3-11 4-12 1-5 0-11-2-10-6-4-3-8-9Q-5-11-2-12Z',
    'M-1-10Q3-3-3 10M1-5 7-8M1-1 9-3M0 2 7 3M-1 5 3 7M0-3-6-7M0 1-8-1M-2 5-6 6'],
  'cobalt-blade': ['M-9-11H7L10-8V8L5 12H-7L-10 9V-7Z', 'M-5-8H5L7-6-5-5Z'],
  'onyx-fan': ['M0 10-12-4Q-7-12 0-11Q8-12 12-4Z', 'M0 8-8-5M0 8-4-9M0 8V-10M0 8 4-9M0 8 8-5'],
  'smoky-quartz': ['M-9-12H8L11-8V8L7 12H-8L-11 8V-8Z', 'M-9-8-5-7 8-9 5-5-5-3-7 8-10 7Z'],
  'amber-glass': ['M0-12C1-7 10-1 11 5 12 12-6 15-10 8-15 1-5-5 0-12Z',
    'M-2-7Q-9 0-7 7Q-10 2-2-7Z'],
  verdigris: ['M-7-10 3-11 11-5 10 5 3 11-7 9-12 0Z', 'M-6-8-3-5-7-1-10-2ZM-1 2 7 0 10 5 3 9-2 7Z'],
  cascade: ['M0-12A4 4 0 1 1 0-4A4 4 0 0 1 0-12ZM3-5A4.8 4.8 0 1 1 3 4.6A4.8 4.8 0 0 1 3-5ZM-1 2A6 5 0 1 1-1 12A6 5 0 0 1-1 2Z',
    'M-2-9Q0-11 3-8M0-2Q3-4 6-1M-5 6Q-2 3 2 5'],
  baroque: ['M-3-11C0-13 8-9 8-6 8-2 13-1 11 4 10 9 4 13-2 11-5 11-11 7-10 3-13-1-8-6-3-11Z',
    'M-5-6C-7-1-7 2-3 3-6-2-2-4-1-7Z'],
  'open-chevron': ['M-12-8-4-11 6-3 2 0-4-6-8-5 2 5-1 8ZM-2-5 2-8 12 2 5 11-3 9-1 5 4 7 7 2Z'],
  interlock: ['M-11-9H4V3H-11ZM-8-6V0H1V-6ZM-2 2H3V-1H11V10H-2ZM1 5V7H8V2H6V5Z'],
  needle: ['M-12 1-8-1 10-1 12 0 10 1-8 2ZM-10-4Q-6-4-5 0-7 4-11 2-13 0-10-4Z',
    'M-10-3Q-7-3-6-1M-4 0 10 0'],
  'copper-comet': ['M-12-5Q-6-4 0-2A6 6 0 1 1 0 5L-12 7-8 3-12 2-8 0Z',
    'M-11-4Q-5-1 2 1M-10 1 3 2M-11 6Q-3 4 3 4'],
  'nacre-fold': ['M-12-8C-5-10-2-6 0-1 4-8 9-9 12-6L9 7Q3 9 0 3-5 9-11 6Z',
    'M-10-6Q-6 1 0 0 5-5 11-5M-10 5Q-3 4 0 0 4 4 10 5'],
  ...hairForms,
};

export const ornamentNames = new Set(Object.keys(forms).concat('beads'));
export const hairOrnamentNames = new Set(Object.keys(hairForms));
const paths = new Map();
const joins = {
  rails: 'M-1-4L2 6',
  doublet: 'M0-3L0 5',
  cascade: 'M0-4 3-5M3 4-1 2',
};
const engraved = new Set(['arc', 'groove', 'bar', 'doublet', 'copper-plate', 'palm',
  'onyx-fan', 'cascade', 'needle', 'copper-comet', 'nacre-fold', 'comb', 'cobalt-barrette',
  'crescent-pin', 'ginkgo-clip', 'laurel-slide', 'nacre-flower', 'jade-pin']);
const cabochons = {
  'crescent-pin': [[-7.1, 2, 1.3, 2.1]],
  'amber-prongs': [[-7.1, -7.2, 3.5, 4.0], [2.7, -5.7, 3.5, 3.3]],
  'nacre-flower': [[0, 0, 2.2, 2.2]],
  'pearl-pins': [[-8, -4.7, 3.8, 4], [-5.3, 6.1, 3.2, 3.2]],
};
const vitreousForms = new Set(['amber-glass', 'smoky-quartz', 'baroque', 'comb',
  'garnet-grip', 'nacre-flower', 'jade-pin', 'lacquer-clasp']);
const polishedInsets = new Set(['deco-slide', 'garnet-grip', 'lacquer-clasp']);

function paintCabochons(ctx, stones, shadow, color, light, lightX, lightY) {
  for (const [x, y, rx, ry] of stones ?? []) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const reflection = ctx.createRadialGradient(lightX * .78, lightY * .87, .04, 0, 0, 1);
    reflection.addColorStop(0, light);
    reflection.addColorStop(.3, color);
    reflection.addColorStop(1, shadow);
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fillStyle = reflection;
    ctx.fill();
    ctx.restore();
  }
}

function ornamentPath(form) {
  if (!paths.has(form)) {
    const [outline, detail] = forms[form];
    paths.set(form, [
      new Path2D(outline),
      detail && new Path2D(detail),
      joins[form] && new Path2D(joins[form]),
    ]);
  }
  return paths.get(form);
}

export function paintOrnament(ctx, form, x, y, width, height, colors, accent, backing = false, incidence = 0, surface) {
  const [dark, mid, light] = colors;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(width / 24, height / 24);
  if (form === 'beads') {
    for (const [x, y, r] of [[-8, 0, 3.8], [0, 2, 5], [8.6, 0.8, 3.3]]) {
      const sheen = ctx.createRadialGradient(x + r * (surface?.lightX ?? -.33), y + r * (surface?.lightY ?? -.33), 0, x, y, r);
      sheen.addColorStop(0, light);
      sheen.addColorStop(0.56, mid);
      sheen.addColorStop(1, dark);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = backing ? dark : sheen;
      ctx.fill();
    }
  } else {
    const [outline, detail, join] = ornamentPath(form);
    const lightX = surface?.lightX ?? -.32, lightY = surface?.lightY ?? -.43;
    const highlight = .34 + incidence * .17 + (lightX + .31) * .22;
    const vitreous = vitreousForms.has(form);
    const sheen = ctx.createLinearGradient(-10 + 6 * incidence, -10 + lightY * 4, 8 + 3 * incidence, 12);
    sheen.addColorStop(0, dark);
    const peak = Math.max(.08, Math.min(.58, highlight));
    if (vitreous) sheen.addColorStop(Math.max(0, peak - .14), mid);
    sheen.addColorStop(peak, light);
    if (vitreous) sheen.addColorStop(peak + .1, mid);
    sheen.addColorStop(.70, mid);
    sheen.addColorStop(1, dark);
    if (join) {
      ctx.lineCap = 'round';
      ctx.lineWidth = 2;
      ctx.strokeStyle = dark;
      ctx.stroke(join);
      if (!backing) {
        ctx.lineWidth = 0.9;
        ctx.strokeStyle = mid;
        ctx.stroke(join);
      }
    }
    ctx.fillStyle = backing ? dark : sheen;
    ctx.fill(outline, 'evenodd');
    ctx.lineJoin = 'round';
    ctx.lineWidth = vitreous ? .35 : .52;
    ctx.strokeStyle = dark;
    ctx.stroke(outline);
    if (!backing) {
      ctx.clip(outline, 'evenodd');
      jewelGrain(ctx, surface, -12, -13, 24, 26);
      if (form === 'comb') {
        for (const [u, v, r] of [[-9, -4, 3.2], [-3, -5, 3.9], [4, 0, 3.4], [9, -6, 3.2]]) {
          const spot = ctx.createRadialGradient(u, v, 0, u, v, r);
          spot.addColorStop(0, dark + 'd6');
          spot.addColorStop(1, dark + '00');
          ctx.fillStyle = spot;
          ctx.fillRect(u - r, v - r, r * 2, r * 2);
        }
      }
      if (surface) {
        const lx = lightX * 13 - incidence * 3, ly = lightY * 16;
        const glint = ctx.createRadialGradient(lx, ly, .2, lx, ly, 6 + surface.roughness * 12);
        const strength = Math.round(38 * (1 - surface.roughness) + 10).toString(16).padStart(2, '0');
        glint.addColorStop(0, light + strength);
        glint.addColorStop(1, light + '00');
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = glint;
        ctx.fillRect(-12, -13, 24, 26);
        if (vitreous) {
          ctx.save();
          ctx.translate(lx * .52, ly * .72);
          ctx.scale(1, .45);
          const reflection = ctx.createRadialGradient(0, 0, .2, 0, 0, form === 'baroque' ? 4.6 : 3.2);
          reflection.addColorStop(0, form === 'baroque' ? '#fff3dfbc' : '#fff0cfbc');
          reflection.addColorStop(1, '#fff0cf00');
          ctx.fillStyle = reflection;
          ctx.fillRect(-5, -5, 10, 10);
          ctx.restore();
        }
      }
      if (detail) {
        ctx.save();
        ctx.globalAlpha *= accent ? .8 : .42;
        ctx.lineWidth = .68;
        ctx.fillStyle = ctx.strokeStyle = accent ?? light;
        if (engraved.has(form)) ctx.stroke(detail);
        else ctx.fill(detail);
        if (accent && polishedInsets.has(form)) {
          const sheen = ctx.createLinearGradient(-7 + lightX * 8, -8 + lightY * 7, 7, 9);
          sheen.addColorStop(0, light + '00');
          sheen.addColorStop(.34, light + '65');
          sheen.addColorStop(.48, accent + '00');
          sheen.addColorStop(1, dark + '9a');
          ctx.fillStyle = sheen;
          ctx.fill(detail);
        }
        ctx.restore();
      }
      if (cabochons[form]) paintCabochons(ctx, cabochons[form], mid, accent ?? light,
        form === 'amber-prongs' ? '#ffe3ad' : '#fff1e6', lightX, lightY);
    }
  }
  ctx.restore();
}
