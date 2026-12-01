import { Component, ElementRef, computed, input, signal, viewChild } from '@angular/core';
import { peruTime, peruTimeSeconds } from '../../../core/peru-time';

export interface ChartPoint {
  t: number;
  v: number;
}

const COMPACT = { w: 300, h: 176 };
const EXPANDED = { w: 640, h: 320 };
const MIN_SPAN_MS = 60_000;
/** Below this span the axis needs seconds to tell its labels apart. */
const SECONDS_SPAN_MS = 5 * 60_000;
/** Shorter drags (in viewBox units) count as a click, not a zoom selection. */
const MIN_DRAG = 6;
const PAD = { left: 34, right: 10, top: 18, bottom: 22 };

function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}

@Component({
  selector: 'app-telemetry-chart',
  templateUrl: './telemetry-chart.html',
  host: { class: 'block' },
})
export class TelemetryChart {
  readonly points = input.required<ChartPoint[]>();
  readonly from = input.required<number>();
  readonly to = input.required<number>();
  readonly color = input.required<string>();
  readonly label = input.required<string>();
  readonly unit = input('');
  readonly decimals = input(0);
  /** Two-state series (presence): step line, 0/1 axis. */
  readonly binary = input(false);
  /** Large version shown in the popup: drag over it to zoom in. */
  readonly expanded = input(false);

  private readonly size = computed(() => (this.expanded() ? EXPANDED : COMPACT));
  protected readonly width = computed(() => this.size().w);
  protected readonly height = computed(() => this.size().h);
  protected readonly plotLeft = PAD.left;
  protected readonly plotRight = computed(() => this.width() - PAD.right);
  protected readonly baseline = computed(() => this.height() - PAD.bottom);

  protected readonly hovered = signal<number | null>(null);
  protected readonly popupOpen = signal(false);
  private readonly popupRef = viewChild<ElementRef<HTMLDialogElement>>('popup');
  protected readonly zoom = signal<[number, number] | null>(null);
  protected readonly drag = signal<{ start: number; end: number } | null>(null);

  /** The x axis fits the readings, not the whole requested period. */
  private readonly xDomain = computed<[number, number]>(() => {
    const zoom = this.zoom();
    if (zoom) return zoom;
    const points = this.points();
    if (!points.length) return [this.from(), this.to()];
    const first = points[0].t;
    const lastReading = points[points.length - 1].t;
    // A presence state holds until the end of the period.
    const last = this.binary() ? Math.max(this.to(), lastReading) : lastReading;
    return [Math.min(first, last - MIN_SPAN_MS), last];
  });

  private readonly visible = computed(() => {
    const [start, end] = this.xDomain();
    const inside = this.points().filter((p) => p.t >= start && p.t <= end);
    if (!this.binary()) return inside;
    const before = this.points().filter((p) => p.t < start).at(-1);
    return before ? [{ t: start, v: before.v }, ...inside] : inside;
  });

  private readonly yDomain = computed<[number, number, number]>(() => {
    if (this.binary()) return [0, 1, 1];
    const values = this.visible().map((p) => p.v);
    if (!values.length) return [0, 1, 1];
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (lo === hi) {
      lo -= 1;
      hi += 1;
    }
    const step = niceStep((hi - lo) / 4);
    return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step, step];
  });

  private x(t: number): number {
    const [start, end] = this.xDomain();
    return PAD.left + ((t - start) / (end - start || 1)) * (this.width() - PAD.left - PAD.right);
  }

  private timeAt(x: number): number {
    const [start, end] = this.xDomain();
    return start + ((x - PAD.left) / (this.width() - PAD.left - PAD.right)) * (end - start);
  }

  private y(v: number): number {
    const [lo, hi] = this.yDomain();
    return this.baseline() - ((v - lo) / (hi - lo)) * (this.height() - PAD.top - PAD.bottom);
  }

  protected readonly coords = computed(() =>
    this.visible().map((p) => ({ ...p, x: this.x(p.t), y: this.y(p.v) })),
  );

  protected readonly yTicks = computed(() => {
    const [lo, hi, step] = this.yDomain();
    const ticks: { y: number; label: string }[] = [];
    for (let v = lo; v <= hi + step / 2; v += step) {
      ticks.push({ y: this.y(v), label: this.binary() ? (v ? 'Sí' : 'No') : String(+v.toFixed(2)) });
    }
    return ticks;
  });

  protected readonly xTicks = computed(() => {
    const [start, end] = this.xDomain();
    const count = end - start < SECONDS_SPAN_MS && !this.expanded() ? 3 : 5;
    return Array.from({ length: count }, (_, i) => {
      const t = start + ((end - start) * i) / (count - 1);
      return { x: this.x(t), label: this.axisTime(t), anchor: i === 0 ? 'start' : i === count - 1 ? 'end' : 'middle' };
    });
  });

  protected readonly linePath = computed(() => {
    const c = this.coords();
    if (!c.length) return '';
    if (!this.binary()) return c.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
    // Step line held until the end of the period.
    let d = `M${c[0].x},${c[0].y}`;
    for (let i = 1; i < c.length; i++) d += ` H${c[i].x} V${c[i].y}`;
    return `${d} H${this.plotRight()}`;
  });

  protected readonly areaPath = computed(() => {
    const c = this.coords();
    if (!c.length) return '';
    const lastX = this.binary() ? this.plotRight() : c[c.length - 1].x;
    return `${this.linePath()} L${lastX},${this.baseline()} L${c[0].x},${this.baseline()} Z`;
  });

  protected readonly peak = computed(() => {
    if (this.binary()) return null;
    const c = this.coords();
    return c.length ? c.reduce((max, p) => (p.v > max.v ? p : max)) : null;
  });

  protected readonly active = computed(() => {
    const i = this.hovered();
    return i === null ? null : (this.coords()[i] ?? null);
  });

  protected format(v: number): string {
    if (this.binary()) return v ? 'Presencia detectada' : 'Sin presencia';
    const n = v.toFixed(this.decimals());
    return this.unit() ? `${n} ${this.unit()}` : n;
  }

  protected readonly time = peruTimeSeconds;

  private axisTime(t: number): string {
    const [start, end] = this.xDomain();
    return end - start < SECONDS_SPAN_MS ? peruTimeSeconds(t) : peruTime(t);
  }

  protected openPopup(): void {
    this.hovered.set(null);
    this.popupOpen.set(true);
    this.popupRef()?.nativeElement.showModal();
  }

  private viewX(event: PointerEvent, svg: Element): number {
    const rect = svg.getBoundingClientRect();
    return ((event.clientX - rect.left) / rect.width) * this.width();
  }

  private plotX(event: PointerEvent, svg: Element): number {
    return Math.min(this.plotRight(), Math.max(PAD.left, this.viewX(event, svg)));
  }

  protected onPointerDown(event: PointerEvent, svg: Element): void {
    if (!this.expanded() || event.button !== 0) return;
    svg.setPointerCapture(event.pointerId);
    const x = this.plotX(event, svg);
    this.drag.set({ start: x, end: x });
  }

  protected onPointerUp(): void {
    const drag = this.drag();
    this.drag.set(null);
    if (!drag || Math.abs(drag.end - drag.start) < MIN_DRAG) return;
    const start = this.timeAt(Math.min(drag.start, drag.end));
    const end = this.timeAt(Math.max(drag.start, drag.end));
    // Nothing to draw with fewer than two readings.
    if (!this.binary() && this.points().filter((p) => p.t >= start && p.t <= end).length < 2) return;
    this.hovered.set(null);
    this.zoom.set([start, end]);
  }

  protected resetZoom(): void {
    this.hovered.set(null);
    this.zoom.set(null);
  }

  protected onPointerMove(event: PointerEvent, svg: Element): void {
    if (this.drag()) {
      const end = this.plotX(event, svg);
      this.drag.update((d) => d && { ...d, end });
    }
    const xView = this.viewX(event, svg);
    const c = this.coords();
    if (!c.length) return;
    let best = 0;
    for (let i = 1; i < c.length; i++) {
      if (Math.abs(c[i].x - xView) < Math.abs(c[best].x - xView)) best = i;
    }
    this.hovered.set(best);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const last = this.coords().length - 1;
    if (last < 0) return;
    const current = this.hovered() ?? last;
    const next =
      event.key === 'ArrowLeft' ? Math.max(0, current - 1)
      : event.key === 'ArrowRight' ? Math.min(last, current + 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    this.hovered.set(next);
  }
}
