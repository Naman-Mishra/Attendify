/* Attendify · Hand-built SVG charts (no external dependencies)
   Every chart is responsive (ResizeObserver), theme-aware (CSS variables)
   and exposes hover tooltips. */

let uid = 0;
const nextId = (p) => `${p}-${++uid}`;

function observeResize(el, render) {
  if (el.__chartRO) el.__chartRO.disconnect();
  let lastW = Math.round(el.clientWidth);
  let raf = 0;
  const ro = new ResizeObserver(() => {
    const w = Math.round(el.clientWidth);
    if (!w || Math.abs(w - lastW) < 2) return;
    lastW = w;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(render);
  });
  ro.observe(el);
  el.__chartRO = ro;
}

function niceMax(v, steps = 4) {
  if (v <= 0) return steps;
  const raw = v / steps;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  return Math.ceil(v / step) * step;
}

function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const t = 0.18;
    const c1x = p1[0] + (p2[0] - p0[0]) * t;
    const c1y = p1[1] + (p2[1] - p0[1]) * t;
    const c2x = p2[0] - (p3[0] - p1[0]) * t;
    const c2y = p2[1] - (p3[1] - p1[1]) * t;
    d += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`;
  }
  return d;
}

function makeTip(el) {
  let tip = el.querySelector(':scope > .chart-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'chart-tip';
    el.appendChild(tip);
  }
  return tip;
}

function placeTip(el, tip, x, y) {
  const w = el.clientWidth;
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  let left = x;
  const min = tw / 2 + 4;
  const max = w - tw / 2 - 4;
  if (min > max) left = w / 2;
  else left = Math.max(min, Math.min(left, max));
  let top = y;
  if (top - th - 10 < 0) {
    tip.style.transform = `translate(-50%, 14px)`;
  } else {
    tip.style.transform = `translate(-50%, calc(-100% - 10px))`;
  }
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

export function chartEmptyHTML(icon, title, text) {
  return `<div class="chart-empty">
    <div class="empty-ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M8 17v-5M13 17V8M18 17v-8"/></svg></div>
    <b>${title}</b><span>${text}</span></div>`;
}

/* ==========================================================================
   Area / line chart (attendance rate over time)
   opts: {
     points: [{ label, value(number|null), raw }],
     height = 260, yMax = 100, ticks = [0,25,50,75,100], target = null,
     color = 'var(--primary)', tip(point) → html, emptyTitle, emptyText,
     formatTick = v => v + '%', xLabels = 'auto' | number
   }
   ========================================================================== */
export function areaChart(el, opts) {
  if (!el) return;
  const state = { hover: -1 };
  const render = () => {
    const W = Math.max(260, el.clientWidth || 600);
    const H = opts.height || 260;
    const pts = opts.points || [];
    if (!pts.length) {
      el.innerHTML = chartEmptyHTML('bar-chart', opts.emptyTitle || 'No data yet', opts.emptyText || 'Data will appear here once attendance is recorded.');
      return;
    }
    const m = { l: 40, r: 16, t: 16, b: 30 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const yMax = opts.yMax ?? 100;
    const yMin = opts.yMin ?? 0;
    const ticks = opts.ticks || [0, 25, 50, 75, 100];
    const n = pts.length;
    const xAt = (i) => (n === 1 ? m.l + iw / 2 : m.l + (i * iw) / (n - 1));
    const yAt = (v) => m.t + ih - ((Math.max(yMin, Math.min(yMax, v)) - yMin) / (yMax - yMin)) * ih;

    const gradId = nextId('ag');
    let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${opts.ariaLabel || 'Trend chart'}">`;
    svg += `<defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${opts.color || 'var(--primary)'}" stop-opacity="0.26"/>
        <stop offset="70%" stop-color="${opts.color || 'var(--primary)'}" stop-opacity="0.05"/>
        <stop offset="100%" stop-color="${opts.color || 'var(--primary)'}" stop-opacity="0"/>
      </linearGradient>
    </defs>`;

    // horizontal grid + y ticks
    ticks.forEach((tv) => {
      const y = yAt(tv);
      svg += `<line class="grid-line" x1="${m.l}" y1="${y}" x2="${W - m.r}" y2="${y}"/>`;
      svg += `<text class="ax" x="${m.l - 9}" y="${y + 4}" text-anchor="end">${opts.formatTick ? opts.formatTick(tv) : tv}</text>`;
    });

    // target line
    if (opts.target !== null && opts.target !== undefined && opts.target >= yMin && opts.target <= yMax) {
      const ty = yAt(opts.target);
      svg += `<line class="target-line" x1="${m.l}" y1="${ty}" x2="${W - m.r}" y2="${ty}"/>`;
      svg += `<text class="target-text" x="${W - m.r}" y="${ty - 6}" text-anchor="end">Target ${opts.target}%</text>`;
    }

    // x labels
    const maxLabels = opts.xLabels === 'auto' || !opts.xLabels ? Math.max(2, Math.floor(iw / 72)) : opts.xLabels;
    const step = Math.max(1, Math.ceil(n / maxLabels));
    const showIdx = new Set();
    for (let i = 0; i < n; i += step) showIdx.add(i);
    showIdx.add(n - 1);
    // avoid overlap of last two labels
    if (n > 1 && showIdx.has(n - 1) && showIdx.has(n - 1 - step) && step === 1) showIdx.delete(n - 1 - step);
    pts.forEach((p, i) => {
      if (!showIdx.has(i)) return;
      const x = xAt(i);
      const anchor = n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
      svg += `<text class="ax" x="${x}" y="${H - 8}" text-anchor="${anchor}">${escapeXml(p.label ?? '')}</text>`;
    });

    // segments of consecutive non-null values
    const segments = [];
    let cur = [];
    pts.forEach((p, i) => {
      if (p.value === null || p.value === undefined || isNaN(p.value)) {
        if (cur.length) segments.push(cur);
        cur = [];
      } else {
        cur.push({ i, x: xAt(i), y: yAt(p.value), v: p.value });
      }
    });
    if (cur.length) segments.push(cur);

    const baseY = m.t + ih;
    segments.forEach((seg) => {
      if (seg.length >= 2) {
        const d = smoothPath(seg.map((s) => [s.x, s.y]));
        const area = `${d} L${seg[seg.length - 1].x.toFixed(2)},${baseY} L${seg[0].x.toFixed(2)},${baseY} Z`;
        svg += `<path class="chart-area" d="${area}" fill="url(#${gradId})"/>`;
        const len = Math.max(300, Math.round(iw * 1.6));
        svg += `<path class="chart-line" d="${d}" stroke="${opts.color || 'var(--primary)'}" style="--len:${len}px;stroke-dasharray:${len}"/>`;
      }
    });

    // dots: show when few points, or for isolated points, or always subtle
    const showDots = n <= 16 || opts.dots === true;
    segments.forEach((seg) => {
      seg.forEach((s, k) => {
        if (showDots || seg.length === 1 || k === seg.length - 1) {
          svg += `<circle class="chart-dot" data-dot="${s.i}" cx="${s.x}" cy="${s.y}" r="${n > 14 && k !== seg.length - 1 ? 2.6 : 3.6}" fill="${opts.color || 'var(--primary)'}"/>`;
        }
      });
    });

    // hover helpers
    svg += `<line class="hover-line" data-hline x1="0" y1="${m.t}" x2="0" y2="${baseY}" style="opacity:0"/>`;
    svg += `<circle data-hdot r="5.5" fill="${opts.color || 'var(--primary)'}" stroke="var(--surface)" stroke-width="2.5" style="opacity:0;pointer-events:none"/>`;
    svg += `<rect data-overlay x="${m.l - 8}" y="${m.t}" width="${iw + 16}" height="${ih}" fill="transparent" style="cursor:crosshair"/>`;
    svg += '</svg>';
    el.innerHTML = svg;
    const tip = makeTip(el);
    const svgEl = el.querySelector('svg');
    const overlay = svgEl.querySelector('[data-overlay]');
    const hline = svgEl.querySelector('[data-hline]');
    const hdot = svgEl.querySelector('[data-hdot]');

    const show = (i) => {
      const p = pts[i];
      if (!p) return;
      state.hover = i;
      const x = xAt(i);
      if (p.value === null || p.value === undefined || isNaN(p.value)) {
        hline.style.opacity = '0';
        hdot.style.opacity = '0';
      } else {
        hline.setAttribute('x1', x);
        hline.setAttribute('x2', x);
        hline.style.opacity = '1';
        hdot.setAttribute('cx', x);
        hdot.setAttribute('cy', yAt(p.value));
        hdot.style.opacity = '1';
      }
      tip.innerHTML = opts.tip ? opts.tip(p, i) : `<div class="tt">${escapeXml(p.label ?? '')}</div><div class="tr"><span>Value</span><b>${p.value ?? '—'}</b></div>`;
      tip.classList.add('show');
      const yy = p.value === null || p.value === undefined ? m.t + ih / 2 : yAt(p.value);
      placeTip(el, tip, x, Math.max(40, yy));
    };
    const hide = () => {
      state.hover = -1;
      hline.style.opacity = '0';
      hdot.style.opacity = '0';
      tip.classList.remove('show');
    };
    overlay.addEventListener('pointermove', (e) => {
      const rect = svgEl.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * W;
      let i = n === 1 ? 0 : Math.round(((px - m.l) / iw) * (n - 1));
      i = Math.max(0, Math.min(n - 1, i));
      show(i);
    });
    overlay.addEventListener('pointerdown', (e) => {
      const rect = svgEl.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * W;
      let i = n === 1 ? 0 : Math.round(((px - m.l) / iw) * (n - 1));
      i = Math.max(0, Math.min(n - 1, i));
      show(i);
    });
    overlay.addEventListener('pointerleave', hide);
  };
  render();
  observeResize(el, render);
}

/* ==========================================================================
   Stacked bar chart
   opts: {
     bars: [{ label, segments: {present, late, leave, absent}, total, raw }],
     series: [{ key, label, color }], height = 240, tip(bar) → html,
     yLabel, integer = true
   }
   ========================================================================== */
export function barChart(el, opts) {
  if (!el) return;
  const render = () => {
    const W = Math.max(260, el.clientWidth || 600);
    const H = opts.height || 240;
    const bars = opts.bars || [];
    const series = opts.series || [];
    const hasData = bars.some((b) => (b.total || 0) > 0 || Object.values(b.segments || {}).some((v) => v > 0));
    if (!bars.length || !hasData) {
      el.innerHTML = chartEmptyHTML('bar-chart', opts.emptyTitle || 'No attendance yet', opts.emptyText || 'Daily totals will appear here once students are marked.');
      return;
    }
    const m = { l: 34, r: 10, t: 14, b: 28 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const rawMax = Math.max(1, ...bars.map((b) => b.total || 0));
    const yMax = niceMax(rawMax, 4);
    const yAt = (v) => m.t + ih - (v / yMax) * ih;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(yMax * f));

    let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${opts.ariaLabel || 'Stacked bar chart'}">`;
    ticks.forEach((tv) => {
      const y = yAt(tv);
      svg += `<line class="grid-line" x1="${m.l}" y1="${y}" x2="${W - m.r}" y2="${y}"/>`;
      svg += `<text class="ax" x="${m.l - 8}" y="${y + 4}" text-anchor="end">${tv}</text>`;
    });

    const n = bars.length;
    const slot = iw / n;
    const barW = Math.max(6, Math.min(38, slot * 0.56));
    const maxLabels = Math.max(2, Math.floor(iw / 46));
    const step = Math.max(1, Math.ceil(n / maxLabels));
    const tip = makeTip(el);

    bars.forEach((b, i) => {
      const cx = m.l + slot * i + slot / 2;
      const x = cx - barW / 2;
      const delay = Math.min(400, i * 32);
      svg += `<rect class="hover-band" x="${m.l + slot * i + 1}" y="${m.t}" width="${slot - 2}" height="${ih}" rx="8"/>`;
      // track (subtle full-height column)
      let acc = 0;
      series.forEach((s, si) => {
        const v = Math.max(0, (b.segments && b.segments[s.key]) || 0);
        if (!v) return;
        const y0 = yAt(acc);
        acc += v;
        const y1 = yAt(acc);
        const h = Math.max(0.5, y0 - y1);
        const isTop = acc >= (b.total || 0) - 1e-6;
        const r = isTop ? Math.min(3, barW / 2) : 0;
        svg += `<rect class="bar-seg" x="${x.toFixed(2)}" y="${y1.toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" fill="${s.color}" rx="${r}" style="animation-delay:${delay}ms"/>`;
      });
      if (i % step === 0 || i === n - 1) {
        if (!(i !== n - 1 && i + step > n - 1 && (n - 1) % step !== 0 && step > 1 && false)) {
          svg += `<text class="ax" x="${cx}" y="${H - 8}" text-anchor="middle">${escapeXml(b.label ?? '')}</text>`;
        }
      }
    });
    svg += '</svg>';
    el.innerHTML = svg;
    const tipEl = makeTip(el);
    const groups = Array.from(el.querySelectorAll('.hover-band'));
    groups.forEach((band, i) => {
      const show = () => {
        groups.forEach((g, gi) => g.classList.toggle('dim', gi !== i));
        const b = bars[i];
        tipEl.innerHTML = opts.tip ? opts.tip(b, i) : `<div class="tt">${escapeXml(b.label)}</div>`;
        tipEl.classList.add('show');
        const svgRect = el.querySelector('svg').getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const px = svgRect.left - elRect.left + m.l + slot * i + slot / 2;
        const topVal = b.total || 0;
        const py = svgRect.top - elRect.top + yAt(topVal);
        placeTip(el, tipEl, px, Math.max(36, py));
      };
      band.style.cursor = 'pointer';
      band.addEventListener('pointerenter', show);
      band.addEventListener('pointerdown', show);
      band.addEventListener('pointerleave', () => {
        groups.forEach((g) => g.classList.remove('dim'));
        tipEl.classList.remove('show');
      });
    });
  };
  render();
  observeResize(el, render);
}

/* ==========================================================================
   Donut chart
   opts: {
     items: [{ key, label, value, color }], centerEl: HTMLElement (optional),
     centerLabel = 'total', onSelect(key) optional, size = 180, thickness = 22
   }
   ========================================================================== */
export function donutChart(el, opts) {
  if (!el) return;
  const items = (opts.items || []).filter((i) => i.value > 0);
  const total = items.reduce((a, b) => a + b.value, 0);
  const S = 180;
  const cx = S / 2;
  const cy = S / 2;
  const sw = opts.thickness || 22;
  const r = S / 2 - sw / 2 - 4;
  const C = 2 * Math.PI * r;
  const center = opts.centerEl;
  const setCenter = (val, label) => {
    if (!center) return;
    center.innerHTML = `<b>${val}</b><span>${escapeXml(label)}</span>`;
  };
  const defaultCenter = () => setCenter(opts.centerValue ?? total, opts.centerLabel || 'Total');
  defaultCenter();

  let svg = `<svg viewBox="0 0 ${S} ${S}" width="${opts.size || 180}" height="${opts.size || 180}" role="img" aria-label="${opts.ariaLabel || 'Distribution chart'}" style="max-width:100%;height:auto">`;
  svg += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--chart-track)" stroke-width="${sw}"/>`;
  if (!total) {
    svg += '</svg>';
    el.innerHTML = svg;
    return;
  }
  const gap = items.length > 1 ? 2.2 : 0;
  let offset = 0;
  items.forEach((it) => {
    const frac = it.value / total;
    const len = Math.max(0, frac * C - gap);
    svg += `<circle class="donut-seg" data-key="${escapeXml(it.key)}" cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${it.color}" stroke-width="${sw}" stroke-linecap="${items.length === 1 || frac > 0.08 ? 'round' : 'butt'}" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" style="transition:stroke-dasharray .6s cubic-bezier(.2,.8,.2,1),stroke-width .18s,opacity .18s"/>`;
    offset += frac * C;
  });
  svg += '</svg>';
  el.innerHTML = svg;
  const segs = Array.from(el.querySelectorAll('.donut-seg'));
  const reset = () => {
    segs.forEach((s) => {
      s.classList.remove('dim');
      s.setAttribute('stroke-width', sw);
    });
    defaultCenter();
    if (opts.onHover) opts.onHover(null);
  };
  segs.forEach((s) => {
    const key = s.dataset.key;
    const it = items.find((x) => x.key === key);
    s.addEventListener('pointerenter', () => {
      segs.forEach((o) => {
        o.classList.toggle('dim', o !== s);
        o.setAttribute('stroke-width', o === s ? sw + 4 : sw);
      });
      setCenter(it.value, `${it.label} · ${Math.round((it.value / total) * 100)}%`);
      if (opts.onHover) opts.onHover(key);
    });
    s.addEventListener('pointerleave', reset);
    s.addEventListener('click', () => {
      if (opts.onSelect) opts.onSelect(key);
    });
  });
}

/* ==========================================================================
   Sparkline (tiny area line)
   ========================================================================== */
export function sparkline(el, values, { color = 'var(--primary)', height = 38 } = {}) {
  if (!el) return;
  const nums = (values || []).map((v) => (v === null || v === undefined || isNaN(v) ? null : Number(v)));
  const valid = nums.filter((v) => v !== null);
  const W = Math.max(80, el.clientWidth || 160);
  const H = height;
  const pad = 5;
  if (valid.length < 2) {
    el.innerHTML = '';
    return;
  }
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const span = max - min || 1;
  const n = nums.length;
  const xAt = (i) => pad + (i * (W - pad * 2)) / (n - 1);
  const yAt = (v) => H - pad - ((v - min) / span) * (H - pad * 2);
  const segs = [];
  let cur = [];
  nums.forEach((v, i) => {
    if (v === null) {
      if (cur.length) segs.push(cur);
      cur = [];
    } else cur.push([xAt(i), yAt(v)]);
  });
  if (cur.length) segs.push(cur);
  const id = nextId('sp');
  let svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".28"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>`;
  segs.forEach((seg) => {
    if (seg.length < 2) return;
    const d = smoothPath(seg);
    svg += `<path d="${d} L${seg[seg.length - 1][0].toFixed(1)},${H} L${seg[0][0].toFixed(1)},${H} Z" fill="url(#${id})"/>`;
    svg += `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  });
  svg += '</svg>';
  el.innerHTML = svg;
}

/* ==========================================================================
   Heatmap — 12 weeks of daily attendance (calendar heat grid)
   days: [{ key:'YYYY-MM-DD', rate, session, present, late, leave, absent, total }]
   ========================================================================== */
const heatTip = { el: null };
function getHeatTip() {
  if (!heatTip.el) {
    heatTip.el = document.createElement('div');
    heatTip.el.className = 'chart-tip';
    heatTip.el.style.position = 'fixed';
    heatTip.el.style.zIndex = '260';
    heatTip.el.style.transform = 'translate(-50%, calc(-100% - 10px))';
    document.body.appendChild(heatTip.el);
  }
  return heatTip.el;
}
function hideHeatTip() {
  if (heatTip.el) heatTip.el.classList.remove('show');
}

function heatLevel(d) {
  if (!d || d.rate === null || d.rate === undefined || !d.total) return 0;
  const r = d.rate;
  if (r < 50) return 1;
  if (r < 75) return 2;
  if (r < 90) return 3;
  if (r < 100) return 4;
  return 5;
}

export function heatmapChart(el, days, { onSelect = null } = {}) {
  if (!el) return;
  const list = days || [];
  if (!list.length) {
    el.innerHTML = `<div class="chart-empty" style="min-height:120px"><b>No history yet</b><span>Daily attendance will build up here.</span></div>`;
    return;
  }
  // Build columns starting on Sunday
  const first = parseDateLocal(list[0].key);
  const padStart = first ? first.getDay() : 0;
  const cells = [];
  for (let i = 0; i < padStart; i++) cells.push(null);
  list.forEach((d) => cells.push(d));
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = cells.length / 7;

  // month labels per column
  const monthLabels = [];
  let lastMonth = -1;
  for (let w = 0; w < weeks; w++) {
    const d = cells[w * 7];
    let label = '';
    if (d) {
      const dt = parseDateLocal(d.key);
      if (dt && dt.getMonth() !== lastMonth) {
        label = dt.toLocaleString('en', { month: 'short' });
        lastMonth = dt.getMonth();
      }
    }
    monthLabels.push(label);
  }
  // avoid cramped labels: hide label if previous label was < 3 weeks ago
  let lastShown = -10;
  monthLabels.forEach((l, i) => {
    if (l) {
      if (i - lastShown < 3) monthLabels[i] = '';
      else lastShown = i;
    }
  });

  let html = `<div class="heatmap-wrap"><div class="heat-months" style="grid-template-columns:repeat(${weeks},15px)">${monthLabels.map((l) => `<span>${l}</span>`).join('')}</div>`;
  html += '<div class="heat-body"><div class="heat-dows"><span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span></div>';
  html += `<div class="heat-grid" style="grid-template-columns:repeat(${weeks},15px)">`;
  // grid-auto-flow: column with 7 rows → fill column by column
  cells.forEach((d) => {
    if (!d) {
      html += '<span class="heat-cell heat-0" style="visibility:hidden"></span>';
      return;
    }
    const lvl = heatLevel(d);
    html += `<span class="heat-cell heat-${lvl}" data-key="${d.key}" tabindex="-1"></span>`;
  });
  html += '</div></div></div>';
  el.innerHTML = html;

  const byKey = Object.fromEntries(list.map((d) => [d.key, d]));
  const tip = getHeatTip();
  el.querySelectorAll('.heat-cell[data-key]').forEach((cell) => {
    const show = (e) => {
      const d = byKey[cell.dataset.key];
      if (!d) return;
      const dt = parseDateLocal(d.key);
      const title = dt ? dt.toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short' }) : d.key;
      if (!d.session) {
        tip.innerHTML = `<div class="tt">${title}</div><div class="tr"><span>No session recorded</span></div>`;
      } else {
        tip.innerHTML = `<div class="tt">${title}</div>
          <div class="tr"><i style="background:var(--st-present)"></i>Present<b>${d.present}</b></div>
          <div class="tr"><i style="background:var(--st-late)"></i>Late<b>${d.late}</b></div>
          <div class="tr"><i style="background:var(--st-leave)"></i>On leave<b>${d.leave}</b></div>
          <div class="tr"><i style="background:var(--st-absent)"></i>Absent<b>${d.absent}</b></div>
          <div class="tr" style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(128,128,128,.25)"><span>Attendance</span><b>${d.rate === null ? '—' : d.rate + '%'}</b></div>`;
      }
      tip.classList.add('show');
      const r = cell.getBoundingClientRect();
      tip.style.left = `${Math.max(90, Math.min(window.innerWidth - 90, r.left + r.width / 2))}px`;
      tip.style.top = `${Math.max(70, r.top)}px`;
    };
    cell.addEventListener('pointerenter', show);
    cell.addEventListener('pointerleave', hideHeatTip);
    if (onSelect) {
      cell.style.cursor = 'pointer';
      cell.addEventListener('click', () => {
        hideHeatTip();
        onSelect(byKey[cell.dataset.key]);
      });
    }
  });
  el.__heatCleanup = () => hideHeatTip();
}

/* ==========================================================================
   Small helpers
   ========================================================================== */
function escapeXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function parseDateLocal(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

export const SERIES = [
  { key: 'present', label: 'Present', color: 'var(--st-present)' },
  { key: 'late', label: 'Late', color: 'var(--st-late)' },
  { key: 'leave', label: 'On leave', color: 'var(--st-leave)' },
  { key: 'absent', label: 'Absent', color: 'var(--st-absent)' },
];
export const STATUS_COLORS = {
  present: 'var(--st-present)',
  late: 'var(--st-late)',
  leave: 'var(--st-leave)',
  absent: 'var(--st-absent)',
};
