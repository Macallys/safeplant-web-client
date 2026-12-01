import { Component, computed, effect, inject, signal } from '@angular/core';
import { DatePipe, NgOptimizedImage } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { EMPTY, catchError, exhaustMap, filter, map, of, startWith, switchMap, timer } from 'rxjs';
import { AppShell } from '../../../shared/app-shell/app-shell';
import { METRICS_API } from '../metrics.api';
import { PlantHistoryResponse, PlantMetricsDashboardItem } from '../metrics.models';
import { ChartPoint, TelemetryChart } from './telemetry-chart';

type Period = '1h' | '6h' | '12h' | '24h';

const PERIOD_HOURS: Record<Period, number> = { '1h': 1, '6h': 6, '12h': 12, '24h': 24 };
const PAGE_SIZE = 5;
const REFRESH_MS = 10_000;

type Load<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; message?: string };

function average(values: number[]): number | null {
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

@Component({
  selector: 'app-history',
  imports: [AppShell, DatePipe, NgOptimizedImage, TelemetryChart],
  templateUrl: './history.html',
  host: { class: 'block' },
})
export class AlertsHistory {
  private readonly api = inject(METRICS_API);
  private readonly router = inject(Router);

  protected readonly periods = Object.keys(PERIOD_HOURS) as Period[];
  protected readonly period = signal<Period>('24h');
  private readonly reloadTick = signal(0);

  private readonly areaId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('areaId'))),
    { initialValue: null },
  );

  // Zone selector: areas come from PlantMetricsDashboard.
  protected readonly areas = toSignal(
    this.api.getDashboard().pipe(
      map((res): Load<PlantMetricsDashboardItem[]> => ({ status: 'ready', data: res.items })),
      catchError(() => of<Load<PlantMetricsDashboardItem[]>>({ status: 'error' })),
    ),
    { initialValue: { status: 'loading' } as Load<PlantMetricsDashboardItem[]> },
  );

  protected readonly areaList = computed(() => {
    const areas = this.areas();
    return areas.status === 'ready' ? areas.data : [];
  });

  protected readonly selectedArea = computed(
    () => this.areaList().find((a) => a.areaId === this.areaId()) ?? null,
  );

  private readonly request = computed(() => {
    const areaId = this.areaId();
    if (!areaId) return null;
    this.reloadTick();
    return { areaId, hours: PERIOD_HOURS[this.period()] };
  });

  // Loads on every change of area/period, then refreshes silently while the tab is visible.
  private readonly result = toSignal(
    toObservable(this.request).pipe(
      filter((req) => req !== null),
      switchMap(({ areaId, hours }) =>
        timer(0, REFRESH_MS).pipe(
          filter((tick) => tick === 0 || !document.hidden),
          // exhaustMap: a slow response is not cancelled by the next tick.
          exhaustMap((tick) => this.fetch(areaId, hours, tick > 0)),
        ),
      ),
    ),
  );

  protected readonly status = computed(() => this.result()?.load.status ?? 'loading');
  protected readonly errorMessage = computed(() => {
    const load = this.result()?.load;
    return load?.status === 'error'
      ? (load.message ?? 'No se pudo cargar el historial del área. Inténtalo de nuevo.')
      : '';
  });
  protected readonly window = computed(() => this.result()?.req ?? null);

  // Refetch keeps the previous frame visible (dimmed) instead of flashing a skeleton.
  private readonly lastData = signal<PlantHistoryResponse | null>(null);
  protected readonly data = this.lastData.asReadonly();

  protected readonly page = signal(0);

  constructor() {
    let shown = '';
    effect(() => {
      const result = this.result();
      if (result?.load.status === 'ready') {
        const { data } = result.load;
        const key = `${result.req.areaId}|${result.req.to - result.req.from}`;
        const lastPage = Math.max(0, Math.ceil(data.alerts.length / PAGE_SIZE) - 1);
        this.lastData.set(data);
        // A refresh keeps the reader on their page; a new area or period starts over.
        this.page.update((page) => (key === shown ? Math.min(page, lastPage) : 0));
        shown = key;
      }
    });

    // `/alerts` has no area: open the first area of the plant.
    effect(() => {
      const first = this.areaList()[0];
      if (!this.areaId() && first) {
        this.router.navigate(['/metrics', first.areaId, 'history'], { replaceUrl: true });
      }
    });
  }

  protected readonly alerts = computed(() =>
    [...(this.data()?.alerts ?? [])].sort((a, b) => b.raisedAt.localeCompare(a.raisedAt)),
  );
  protected readonly activeAlerts = computed(() => this.alerts().filter((a) => a.withdrawnAt === null).length);
  protected readonly withdrawnAlerts = computed(() => this.alerts().filter((a) => a.withdrawnAt !== null));
  protected readonly meanResolutionMinutes = computed(() => {
    const ms = average(
      this.withdrawnAlerts().map((a) => Date.parse(a.withdrawnAt!) - Date.parse(a.raisedAt)),
    );
    return ms === null ? null : ms / 60_000;
  });
  protected readonly actions = computed(() => this.data()?.actions ?? []);
  protected readonly succeededActions = computed(() => this.actions().filter((a) => a.succeeded).length);

  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.alerts().length / PAGE_SIZE)));
  protected readonly pages = computed(() => Array.from({ length: this.pageCount() }, (_, i) => i));
  protected readonly pageAlerts = computed(() =>
    this.alerts().slice(this.page() * PAGE_SIZE, (this.page() + 1) * PAGE_SIZE),
  );
  protected readonly pageStart = computed(() => this.page() * PAGE_SIZE);

  protected readonly co2Points = computed<ChartPoint[]>(() =>
    (this.data()?.carbonDioxideReadings ?? []).map((r) => ({ t: Date.parse(r.recordedAt), v: r.ppm })),
  );
  protected readonly noisePoints = computed<ChartPoint[]>(() =>
    (this.data()?.noiseReadings ?? []).map((r) => ({ t: Date.parse(r.recordedAt), v: r.db })),
  );
  protected readonly presencePoints = computed<ChartPoint[]>(() =>
    (this.data()?.presenceChanges ?? []).map((r) => ({
      t: Date.parse(r.recordedAt),
      v: r.state === 'Detected' ? 1 : 0,
    })),
  );

  protected readonly co2Latest = computed(() => this.co2Points().at(-1)?.v ?? null);
  protected readonly co2Average = computed(() => average(this.co2Points().map((p) => p.v)));
  protected readonly noiseLatest = computed(() => this.noisePoints().at(-1)?.v ?? null);
  protected readonly noiseAverage = computed(() => average(this.noisePoints().map((p) => p.v)));
  protected readonly presenceDetections = computed(() => this.presencePoints().filter((p) => p.v === 1).length);

  protected readonly isEmpty = computed(() => {
    const d = this.data();
    return (
      !!d &&
      !d.alerts.length &&
      !d.actions.length &&
      !d.carbonDioxideReadings.length &&
      !d.noiseReadings.length &&
      !d.presenceChanges.length
    );
  });

  private fetch(areaId: string, hours: number, background: boolean) {
    const to = Date.now();
    const req = { areaId, from: to - hours * 3_600_000, to };
    const response = this.api
      .getHistory(areaId, new Date(req.from).toISOString(), new Date(req.to).toISOString())
      .pipe(
        map((data) => ({ req, load: { status: 'ready', data } as Load<PlantHistoryResponse> })),
        // A failed background refresh keeps the last data on screen; the next tick retries.
        catchError((error: unknown) =>
          background
            ? EMPTY
            : of({ req, load: { status: 'error', message: historyError(error) } as Load<PlantHistoryResponse> }),
        ),
      );

    return background
      ? response
      : response.pipe(startWith({ req, load: { status: 'loading' } as Load<PlantHistoryResponse> }));
  }

  protected selectArea(areaId: string): void {
    this.router.navigate(['/metrics', areaId, 'history']);
  }

  protected reload(): void {
    this.reloadTick.update((n) => n + 1);
  }

  protected duration(raisedAt: string, withdrawnAt: string): string {
    const minutes = Math.round((Date.parse(withdrawnAt) - Date.parse(raisedAt)) / 60_000);
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }
}

function historyError(error: unknown): string {
  if (error instanceof HttpErrorResponse && error.status === 422 && readCode(error.error) === 'invalid_period') {
    return 'El periodo tiene que empezar antes de terminar y durar 31 días como máximo.';
  }

  return 'No se pudo cargar el historial del área. Inténtalo de nuevo.';
}

function readCode(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('code' in body)) {
    return null;
  }

  const code = body.code;
  return typeof code === 'string' ? code : null;
}
