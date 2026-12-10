import { Component, computed, input, signal } from '@angular/core';

export interface ChartSeries {
  name: string;
  color: string;
  values: (number | null)[];
}

export interface ChartSeriesStats {
  min: number | null;
  max: number | null;
  avg: number | null;
  median: number | null;
}

export interface ChartBand {
  min: (number | null)[];
  max: (number | null)[];
  median: (number | null)[];
}

const PAD_LEFT = 44;
const PAD_RIGHT = 12;
const PAD_TOP = 12;
const PAD_BOTTOM = 24;
const VIEW_W = 640;
const Y_STEPS = 4;
const HOVER_STEP_MS = 15 * 60 * 1000;

/** Small multiples line chart (shared x-axis, 1-2 series) with crosshair hover. No dual axis —
 * series passed in must already share one y-scale (same unit/range). */
@Component({
  selector: 'app-line-chart',
  template: `
    <div class="chart-root" (pointerleave)="onLeave()">
      <svg
        [attr.viewBox]="'0 0 ' + viewW + ' ' + viewH()"
        preserveAspectRatio="none"
        [style.height.px]="height()"
        (pointermove)="onMove($event, svgEl)"
        #svgEl
      >
        <!-- gridlines -->
        @for (t of yTicks(); track t) {
          <line class="grid" [attr.x1]="plot().left" [attr.x2]="plot().right"
                [attr.y1]="plot().yAt(t)" [attr.y2]="plot().yAt(t)"></line>
          <text class="tick y-tick" [attr.x]="plot().left - 6" [attr.y]="plot().yAt(t)">{{ valueFormat()(t) }}</text>
        }
        <line class="axis" [attr.x1]="plot().left" [attr.x2]="plot().right"
              [attr.y1]="plot().bottom" [attr.y2]="plot().bottom"></line>

        @for (i of xTickIdxs(); track i) {
          <text class="tick x-tick" [attr.x]="plot().xAt(i)" [attr.y]="plot().bottom + 16">{{ xFormat()(x()[i]) }}</text>
        }

        @for (b of bandPaths(); track $index) {
          @if (b) {
            <path class="band" [attr.d]="b.maxD" [attr.stroke]="b.color"></path>
            <path class="band" [attr.d]="b.minD" [attr.stroke]="b.color"></path>
          }
        }

        @for (p of paths(); track p.series.name) {
          <path class="line" [attr.d]="p.d" [attr.stroke]="p.series.color"></path>
          @if (lastPoint(p.series); as lp) {
            <circle class="end-dot" [attr.cx]="lp.x" [attr.cy]="lp.y" [attr.fill]="p.series.color"></circle>
          }
        }

        @if (hoverIndex() !== null) {
          <line class="crosshair" [attr.x1]="crosshairX()" [attr.x2]="crosshairX()"
                [attr.y1]="plot().top" [attr.y2]="plot().bottom"></line>
          @for (s of series(); track s.name) {
            @if (valueAt(s, hoverIndex()!); as v) {
              <circle class="hover-dot" [attr.cx]="plot().xAt(hoverIndex()!)" [attr.cy]="plot().yAt(v.y)" [attr.fill]="s.color"></circle>
            }
          }
        }
      </svg>

      @if (hoverIndex() !== null) {
        <div class="tooltip" [style.left]="(crosshairX() / viewW * 100) + '%'">
          <div class="tooltip-date">{{ fullDateTime(hoverTimeMs()!) }}</div>
          @for (s of series(); track s.name; let i = $index) {
            <div class="tooltip-series">
              <div class="tooltip-row">
                <span class="tooltip-key" [style.background]="s.color"></span>
                <span class="tooltip-name">{{ s.name }}</span>
                <span class="tooltip-value">{{ fmt(s.values[hoverIndex()!]) }}</span>
              </div>
              @if (bands()?.[i]; as b) {
                <div class="tooltip-sub">
                  min {{ fmtStat(b.min[hoverIndex()!]) }}
                  &middot; med {{ fmtStat(b.median[hoverIndex()!]) }}
                  &middot; max {{ fmtStat(b.max[hoverIndex()!]) }}
                </div>
              }
            </div>
          }
        </div>
      }
    </div>

    @if (stats(); as st) {
      <table class="stats">
        <thead>
          <tr>
            <th></th>
            <th>Min</th><th>Max</th><th>Avg</th><th>Median</th>
          </tr>
        </thead>
        <tbody>
          @for (s of series(); track s.name; let i = $index) {
            <tr>
              <td class="stats-name"><span class="swatch" [style.background]="s.color"></span>{{ s.name }}</td>
              <td>{{ fmtStat(st[i]?.min) }}</td>
              <td>{{ fmtStat(st[i]?.max) }}</td>
              <td>{{ fmtStat(st[i]?.avg) }}</td>
              <td>{{ fmtStat(st[i]?.median) }}</td>
            </tr>
          }
        </tbody>
      </table>
    } @else if (series().length > 1) {
      <ul class="legend">
        @for (s of series(); track s.name) {
          <li><span class="swatch" [style.background]="s.color"></span>{{ s.name }}</li>
        }
      </ul>
    }
  `,
  styles: [`
    .chart-root { position: relative; width: 100%; }
    svg { width: 100%; display: block; touch-action: none; }
    .grid { stroke: var(--ion-color-step-150, #333); stroke-width: 1; }
    .axis { stroke: var(--ion-color-step-250, #4d4d4d); stroke-width: 1; }
    .tick { fill: var(--ion-color-medium, #92949c); font-size: 10px; }
    .y-tick { text-anchor: end; dominant-baseline: middle; }
    .x-tick { text-anchor: middle; }
    .line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
    .band { fill: none; stroke-width: 1.5; stroke-dasharray: 4 3; stroke-linejoin: round; stroke-linecap: round; opacity: 0.5; }
    .end-dot { r: 4; stroke: var(--ion-color-step-50, #1e1e24); stroke-width: 2; }
    .crosshair { stroke: var(--ion-color-medium, #92949c); stroke-width: 1; opacity: 0.6; }
    .hover-dot { r: 4; stroke: var(--ion-color-step-50, #1e1e24); stroke-width: 2; }
    .tooltip {
      position: absolute; top: 4px; transform: translateX(-50%);
      background: var(--ion-color-step-100, #28282f); border: 1px solid var(--ion-color-step-250, #4d4d4d);
      border-radius: 6px; padding: 6px 8px; font-size: 0.75rem; white-space: nowrap; pointer-events: none;
      max-width: calc(100% - 8px);
    }
    .tooltip-date { color: var(--ion-color-medium, #92949c); margin-bottom: 2px; }
    .tooltip-series + .tooltip-series { margin-top: 4px; }
    .tooltip-row { display: flex; align-items: center; gap: 6px; }
    .tooltip-key { width: 10px; height: 2px; border-radius: 1px; display: inline-block; }
    .tooltip-name { color: var(--ion-color-medium, #92949c); }
    .tooltip-value { margin-left: auto; font-weight: 600; font-variant-numeric: tabular-nums; }
    .tooltip-sub { padding-left: 16px; color: var(--ion-color-medium, #92949c); font-size: 0.7rem; font-variant-numeric: tabular-nums; }
    .legend { list-style: none; display: flex; flex-wrap: wrap; gap: 12px; padding: 6px 0 0; margin: 0; font-size: 0.8rem; color: var(--ion-color-medium, #92949c); }
    .legend li { display: flex; align-items: center; gap: 6px; }
    .swatch { width: 10px; height: 10px; border-radius: 2px; display: inline-block; vertical-align: middle; margin-right: 6px; }
    .stats { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 0.78rem; }
    .stats th { text-align: right; font-weight: 400; color: var(--ion-color-medium, #92949c); padding: 2px 0 4px 10px; }
    .stats td { text-align: right; padding: 2px 0 2px 10px; font-variant-numeric: tabular-nums; vertical-align: middle; }
    .stats-name { text-align: left !important; padding-left: 0 !important; }
  `],
})
export class LineChartComponent {
  readonly x = input.required<number[]>();
  readonly series = input.required<ChartSeries[]>();
  readonly height = input(180);
  readonly yMin = input(0);
  readonly yMax = input<number | null>(null);
  readonly valueFormat = input<(v: number) => string>((v) => v.toFixed(0));
  readonly stats = input<(ChartSeriesStats | null)[] | null>(null);
  readonly bands = input<(ChartBand | null)[] | null>(null);
  readonly xFormat = input<(ms: number) => string>((ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

  readonly hoverIndex = signal<number | null>(null);
  readonly hoverTimeMs = signal<number | null>(null);
  readonly viewW = VIEW_W;
  readonly viewH = computed(() => this.height());

  readonly domainMax = computed(() => {
    const explicit = this.yMax();
    if (explicit !== null) return explicit;
    let max = 0;
    for (const s of this.series()) for (const v of s.values) if (v !== null && v > max) max = v;
    // The min/max band can poke above the avg series it shadows — without this the dashed
    // "max" line would get clipped off the top of the chart.
    for (const b of this.bands() ?? []) for (const v of b?.max ?? []) if (v !== null && v > max) max = v;
    return max <= 0 ? 10 : max * 1.15;
  });

  readonly plot = computed(() => {
    const w = this.viewW;
    const h = this.viewH();
    const left = PAD_LEFT;
    const right = w - PAD_RIGHT;
    const top = PAD_TOP;
    const bottom = h - PAD_BOTTOM;
    const xs = this.x();
    const n = xs.length;
    const xAt = (i: number) => (n <= 1 ? left : left + ((right - left) * i) / (n - 1));
    const yMin = this.yMin();
    const yMax = this.domainMax();
    const yAt = (v: number) => bottom - ((v - yMin) / (yMax - yMin || 1)) * (bottom - top);
    return { left, right, top, bottom, xAt, yAt };
  });

  readonly paths = computed(() => {
    const { xAt, yAt } = this.plot();
    return this.series().map((s) => {
      const segments: string[] = [];
      let current: string[] = [];
      s.values.forEach((v, i) => {
        if (v === null) {
          if (current.length) { segments.push(current.join(' ')); current = []; }
          return;
        }
        current.push(`${current.length ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`);
      });
      if (current.length) segments.push(current.join(' '));
      return { series: s, d: segments.join(' ') };
    });
  });

  readonly bandPaths = computed(() => {
    const { xAt, yAt } = this.plot();
    const bandsVal = this.bands();
    if (!bandsVal) return [];
    const buildPath = (values: (number | null)[]) => {
      const segments: string[] = [];
      let current: string[] = [];
      values.forEach((v, i) => {
        if (v === null) {
          if (current.length) { segments.push(current.join(' ')); current = []; }
          return;
        }
        current.push(`${current.length ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`);
      });
      if (current.length) segments.push(current.join(' '));
      return segments.join(' ');
    };
    return this.series().map((s, i) => {
      const b = bandsVal[i];
      if (!b) return null;
      return { color: s.color, minD: buildPath(b.min), maxD: buildPath(b.max) };
    });
  });

  readonly yTicks = computed(() => {
    const max = this.domainMax();
    const min = this.yMin();
    return Array.from({ length: Y_STEPS + 1 }, (_, i) => min + ((max - min) * i) / Y_STEPS);
  });

  readonly xTickIdxs = computed(() => {
    const n = this.x().length;
    if (n === 0) return [];
    if (n <= 5) return Array.from({ length: n }, (_, i) => i);
    return Array.from({ length: Y_STEPS + 1 }, (_, i) => Math.round(((n - 1) * i) / Y_STEPS));
  });

  lastPoint(s: ChartSeries): { x: number; y: number } | null {
    const { xAt, yAt } = this.plot();
    for (let i = s.values.length - 1; i >= 0; i--) {
      const v = s.values[i];
      if (v !== null) return { x: xAt(i), y: yAt(v) };
    }
    return null;
  }

  valueAt(s: ChartSeries, i: number): { y: number } | null {
    const v = s.values[i];
    return v === null ? null : { y: v };
  }

  fullDateTime(ms: number): string {
    return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  fmt(v: number | null): string {
    return v === null ? '—' : this.valueFormat()(v);
  }

  fmtStat(v: number | null | undefined): string {
    return v === null || v === undefined ? '—' : this.valueFormat()(v);
  }

  onMove(evt: PointerEvent, svg: Element): void {
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0) return;
    const relX = ((evt.clientX - rect.left) / rect.width) * this.viewW;
    const { left, right } = this.plot();
    const xs = this.x();
    const n = xs.length;
    if (n === 0) return;
    const clamped = Math.max(left, Math.min(right, relX));

    // The crosshair snaps to fixed 15-min steps (independent of bucket size, which can be
    // 1h/6h/1d) so it reads like a real timeline instead of lurching from bucket to bucket.
    const tMin = xs[0];
    const tMax = xs[n - 1];
    const frac = right > left ? (clamped - left) / (right - left) : 0;
    const rawTime = tMin + frac * (tMax - tMin);
    const snapped = Math.round(rawTime / HOVER_STEP_MS) * HOVER_STEP_MS;
    const hoverTime = Math.max(tMin, Math.min(tMax, snapped));
    this.hoverTimeMs.set(hoverTime);

    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(xs[i] - hoverTime);
      if (d < bestDist) { bestDist = d; best = i; }
    }
    this.hoverIndex.set(best);
  }

  onLeave(): void {
    this.hoverIndex.set(null);
    this.hoverTimeMs.set(null);
  }

  crosshairX(): number {
    const t = this.hoverTimeMs();
    if (t === null) return 0;
    const { left, right } = this.plot();
    const xs = this.x();
    const n = xs.length;
    if (n < 2) return left;
    const tMin = xs[0];
    const tMax = xs[n - 1];
    const frac = tMax > tMin ? (t - tMin) / (tMax - tMin) : 0;
    return left + frac * (right - left);
  }
}
