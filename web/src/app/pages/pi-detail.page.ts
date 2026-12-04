import { Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  IonBackButton, IonBadge, IonButton, IonButtons, IonCard, IonCardContent, IonCardHeader, IonCardTitle, IonContent,
  IonHeader, IonIcon, IonInput, IonItem, IonLabel, IonList, IonNote, IonSegment, IonSegmentButton, IonSpinner,
  IonText, IonTitle, IonToolbar,
} from '@ionic/angular';
import { firstValueFrom, switchMap, timer } from 'rxjs';

import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ColumnMenuComponent } from '../core/column-menu.component';
import { errorMessage } from '../core/errors';
import { dateTime, statusColor } from '../core/format';
import { ChartBand, ChartSeries, LineChartComponent } from '../core/line-chart.component';
import { HistoryRange, LogEntry, PiDetail, PiHistoryResponse } from '../core/models';
import { TableSort, compareDates, compareStrings } from '../core/table-sort';
import { ColumnDef, TableColumns } from '../core/table-columns';

const COLOR_CPU = '#338ced';
const COLOR_RAM = '#e76624';
const COLOR_TEMP = '#338ced';
const AUTO_REFRESH_MS = 10_000;

type SortColumn = 'when' | 'action' | 'status' | 'user';
type Col = SortColumn | 'command';

const COLUMNS: ColumnDef<Col>[] = [
  { key: 'when', label: 'When', defaultWidth: 150 },
  { key: 'action', label: 'Action', defaultWidth: 100 },
  { key: 'status', label: 'Status', defaultWidth: 100 },
  { key: 'user', label: 'User', defaultWidth: 110 },
  { key: 'command', label: 'Command', defaultWidth: 220 },
];

@Component({
  selector: 'app-pi-detail',
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button defaultHref="/inventory"></ion-back-button></ion-buttons>
        <ion-title>Pi {{ position() }}</ion-title>
        @if (canAct) {
          <ion-buttons slot="end">
            <ion-button (click)="healthCheck()" [disabled]="starting() || !pi()">
              <ion-icon slot="start" name="pulse-outline"></ion-icon> Health check
            </ion-button>
          </ion-buttons>
        }
      </ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding">
      <div class="page-narrow">
        @if (error()) { <ion-text color="danger"><p>{{ error() }}</p></ion-text> }
        @if (pi(); as p) {
          <table class="data details">
            <tbody>
              <tr><th>Status</th><td><ion-badge [color]="statusColor(p.status)">{{ p.status }}</ion-badge></td></tr>
              <tr><th>Hostname</th><td>{{ p.hostname ?? '—' }}</td></tr>
              <tr><th>IP</th><td>{{ p.ip ?? '—' }}</td></tr>
              <tr><th>MAC</th><td>{{ p.mac }}</td></tr>
              <tr><th>Pi version</th><td>{{ p.pi_version ?? '—' }}</td></tr>
              <tr><th>Serial</th><td>{{ p.serial ?? '—' }}</td></tr>
              <tr><th>Tags</th><td class="wrap">{{ p.tags.join(', ') || '—' }}</td></tr>
              <tr><th>Last seen</th><td>{{ dateTime(p.last_seen) }}</td></tr>
              <tr><th>Added</th><td>{{ dateTime(p.created_at) }}</td></tr>
            </tbody>
          </table>
        } @else if (!error()) {
          <div class="ion-text-center"><ion-spinner></ion-spinner></div>
        }

        <div class="section-head history-head">
          <h3>History</h3>
          <ion-segment [value]="range()" (ionChange)="setRange($any($event.detail.value))">
            <ion-segment-button value="24h"><ion-label>24h</ion-label></ion-segment-button>
            <ion-segment-button value="7d"><ion-label>7d</ion-label></ion-segment-button>
            <ion-segment-button value="30d"><ion-label>30d</ion-label></ion-segment-button>
          </ion-segment>
        </div>
        <div class="charts-row">
          <ion-card>
            <ion-card-header><ion-card-title>CPU &amp; RAM usage</ion-card-title></ion-card-header>
            <ion-card-content>
              @if (!history()) {
                <p class="muted">Loading…</p>
              } @else if (historyX().length === 0) {
                <p class="muted">No health-check samples yet in this range.</p>
              } @else {
                <app-line-chart [x]="historyX()" [series]="usageSeries()" [stats]="usageStats()" [bands]="usageBands()"
                                [valueFormat]="pctFormat" [xFormat]="xFormat()"></app-line-chart>
              }
            </ion-card-content>
          </ion-card>
          <ion-card>
            <ion-card-header><ion-card-title>Temperature</ion-card-title></ion-card-header>
            <ion-card-content>
              @if (!history()) {
                <p class="muted">Loading…</p>
              } @else if (historyX().length === 0) {
                <p class="muted">No health-check samples yet in this range.</p>
              } @else {
                <app-line-chart [x]="historyX()" [series]="tempSeries()" [stats]="tempStats()" [bands]="tempBands()"
                                [valueFormat]="tempFormat" [xFormat]="xFormat()"></app-line-chart>
              }
            </ion-card-content>
          </ion-card>
        </div>

        @if (canExecute) {
          <ion-card>
            <ion-card-header><h3>Execute command</h3></ion-card-header>
            <ion-card-content>
              <form (ngSubmit)="execute()">
                <ion-list lines="full">
                  <ion-item>
                    <ion-input label="Command" labelPlacement="stacked" placeholder="e.g. ps aux"
                               name="command" [(ngModel)]="command" [disabled]="executing()" required></ion-input>
                  </ion-item>
                  <ion-item>
                    <ion-input label="SSH username (optional)" labelPlacement="stacked"
                               name="username" [(ngModel)]="sshUsername" [disabled]="executing()"></ion-input>
                  </ion-item>
                  <ion-item>
                    <ion-input label="Sudo password (optional)" labelPlacement="stacked" type="password"
                               name="sudoPassword" [(ngModel)]="sudoPassword" [disabled]="executing()"
                               placeholder="Will not be stored"></ion-input>
                  </ion-item>
                </ion-list>
                <ion-note class="muted">Password transmitted once, never stored or logged.</ion-note>
                <div class="execute-actions">
                  <ion-button type="submit" [disabled]="executing() || !command.trim()">
                    {{ executing() ? 'Running…' : 'Execute' }}
                  </ion-button>
                </div>
              </form>
            </ion-card-content>
          </ion-card>
        }

        @if (canAct) {
        <div class="section-head">
          <h3>Recent actions</h3>
          <app-column-menu [cols]="cols" triggerId="pi-detail-cols"></app-column-menu>
        </div>
        @if (actions().length === 0) {
          <p class="muted">None yet.</p>
        } @else {
          <div class="table-scroll">
            <table class="data">
              <thead>
                <tr>
                  @if (cols.isVisible('when')) {
                    <th (click)="sort.sortBy('when')" class="sortable" [style.width.px]="cols.width('when')">
                      When{{ sort.indicator('when') }}<span class="resize-handle" (pointerdown)="cols.startResize('when', $event)"></span>
                    </th>
                  }
                  @if (cols.isVisible('action')) {
                    <th (click)="sort.sortBy('action')" class="sortable" [style.width.px]="cols.width('action')">
                      Action{{ sort.indicator('action') }}<span class="resize-handle" (pointerdown)="cols.startResize('action', $event)"></span>
                    </th>
                  }
                  @if (cols.isVisible('status')) {
                    <th (click)="sort.sortBy('status')" class="sortable" [style.width.px]="cols.width('status')">
                      Status{{ sort.indicator('status') }}<span class="resize-handle" (pointerdown)="cols.startResize('status', $event)"></span>
                    </th>
                  }
                  @if (cols.isVisible('user')) {
                    <th (click)="sort.sortBy('user')" class="sortable" [style.width.px]="cols.width('user')">
                      User{{ sort.indicator('user') }}<span class="resize-handle" (pointerdown)="cols.startResize('user', $event)"></span>
                    </th>
                  }
                  @if (cols.isVisible('command')) {
                    <th [style.width.px]="cols.width('command')">
                      Command<span class="resize-handle" (pointerdown)="cols.startResize('command', $event)"></span>
                    </th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (a of sortedActions(); track a.id) {
                  <tr class="clickable" [routerLink]="['/actions', a.id]">
                    @if (cols.isVisible('when')) { <td>{{ dateTime(a.timestamp) }}</td> }
                    @if (cols.isVisible('action')) { <td>{{ a.action }}</td> }
                    @if (cols.isVisible('status')) { <td><ion-badge [color]="statusColor(a.status)">{{ a.status }}</ion-badge></td> }
                    @if (cols.isVisible('user')) { <td>{{ a.user }}</td> }
                    @if (cols.isVisible('command')) { <td class="wrap">{{ a.command ?? '' }}</td> }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
        }
      </div>
    </ion-content>
  `,
  styles: [`
    table.details th { width: 10rem; }
    th.sortable { cursor: pointer; user-select: none; white-space: nowrap; }
    th.sortable:hover { opacity: 0.7; }
    .section-head { display: flex; align-items: center; justify-content: space-between; }
    .history-head { margin-top: 20px; }
    .history-head h3 { margin: 0; }
    .history-head ion-segment { max-width: 220px; }
    .charts-row { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; margin-bottom: 20px; }
    .charts-row ion-card { flex: 1 1 18rem; margin: 0; }
    .execute-actions { display: flex; justify-content: flex-end; margin-top: 8px; }
  `],
  imports: [
    FormsModule, RouterLink, IonHeader, IonToolbar, IonButtons, IonBackButton, IonTitle, IonButton, IonIcon,
    IonContent, IonText, IonBadge, IonSpinner, IonCard, IonCardHeader, IonCardContent, IonList, IonItem, IonInput,
    IonNote, ColumnMenuComponent, IonSegment, IonSegmentButton, IonLabel, IonCardTitle, LineChartComponent,
  ],
})
export class PiDetailPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  /** Route param :position */
  readonly position = input.required<string>();

  readonly canAct = this.auth.can('operator');
  // Arbitrary command execution is admin-only fleet-wide — see docs/design/web-service.md → "Roles & permissions".
  readonly canExecute = this.auth.can('admin');
  readonly statusColor = statusColor;
  readonly dateTime = dateTime;

  readonly pi = signal<PiDetail | null>(null);
  readonly actions = signal<LogEntry[]>([]);
  readonly error = signal<string | null>(null);
  readonly starting = signal(false);
  readonly executing = signal(false);
  command = '';
  sshUsername = '';
  sudoPassword = '';
  // No default column: preserve the API's own order (newest first) until the user clicks a header.
  readonly sort = new TableSort<LogEntry, SortColumn>({
    when: (a, b) => compareDates(a.timestamp, b.timestamp),
    action: (a, b) => compareStrings(a.action, b.action),
    status: (a, b) => compareStrings(a.status, b.status),
    user: (a, b) => compareStrings(a.user, b.user),
  });
  readonly cols = new TableColumns<Col>(COLUMNS, 'pi-detail-actions');
  readonly sortedActions = computed(() => this.sort.apply(this.actions()));

  readonly range = signal<HistoryRange>('24h');
  readonly history = signal<PiHistoryResponse | null>(null);
  readonly pctFormat = (v: number) => `${v.toFixed(0)}%`;
  readonly tempFormat = (v: number) => `${v.toFixed(0)}°`;

  readonly historyX = computed(() => (this.history()?.points ?? []).map((p) => new Date(p.timestamp).getTime()));
  readonly usageSeries = computed<ChartSeries[]>(() => {
    const pts = this.history()?.points ?? [];
    return [
      { name: 'CPU', color: COLOR_CPU, values: pts.map((p) => p.avg_cpu_1m) },
      { name: 'RAM', color: COLOR_RAM, values: pts.map((p) => p.avg_mem_percent) },
    ];
  });
  readonly tempSeries = computed<ChartSeries[]>(() => {
    const pts = this.history()?.points ?? [];
    return [{ name: 'Temp', color: COLOR_TEMP, values: pts.map((p) => p.avg_temp_c) }];
  });
  readonly usageStats = computed(() => {
    const h = this.history();
    return h ? [h.cpu, h.mem] : null;
  });
  readonly tempStats = computed(() => {
    const h = this.history();
    return h ? [h.temp] : null;
  });
  readonly usageBands = computed<(ChartBand | null)[] | null>(() => {
    const pts = this.history()?.points;
    if (!pts?.length) return null;
    return [
      { min: pts.map((p) => p.min_cpu_1m), max: pts.map((p) => p.max_cpu_1m), median: pts.map((p) => p.med_cpu_1m) },
      { min: pts.map((p) => p.min_mem_percent), max: pts.map((p) => p.max_mem_percent), median: pts.map((p) => p.med_mem_percent) },
    ];
  });
  readonly tempBands = computed<(ChartBand | null)[] | null>(() => {
    const pts = this.history()?.points;
    if (!pts?.length) return null;
    return [{ min: pts.map((p) => p.min_temp_c), max: pts.map((p) => p.max_temp_c), median: pts.map((p) => p.med_temp_c) }];
  });

  xFormat(): (ms: number) => string {
    const r = this.range();
    if (r === '24h') return (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return (ms) => new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  constructor() {
    // Auto-refresh so a health check triggered elsewhere shows up without a manual click.
    timer(AUTO_REFRESH_MS, AUTO_REFRESH_MS)
      .pipe(switchMap(() => this.loadHistory()), takeUntilDestroyed(this.destroyRef))
      .subscribe();
  }

  setRange(r: HistoryRange): void {
    if (r === this.range()) return;
    this.range.set(r);
    void this.loadHistory();
  }

  async loadHistory(): Promise<void> {
    try {
      this.history.set(await firstValueFrom(this.api.piHistory(this.position(), this.range())));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async ngOnInit(): Promise<void> {
    try {
      const [pi, actions] = await Promise.all([
        firstValueFrom(this.api.pi(this.position())),
        // Activity log is operator+ — viewers don't see recent actions
        this.canAct ? firstValueFrom(this.api.logs({ pi: this.position(), limit: 20 })) : Promise.resolve([]),
      ]);
      this.pi.set(pi);
      this.actions.set(actions);
      void this.loadHistory();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async healthCheck(): Promise<void> {
    this.starting.set(true);
    try {
      const queued = await firstValueFrom(this.api.healthCheck([this.position()]));
      await this.router.navigate(['/actions', queued.action_id]);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.starting.set(false);
    }
  }

  async execute(): Promise<void> {
    if (!this.command.trim()) return;
    this.executing.set(true);
    try {
      const queued = await firstValueFrom(
        this.api.executeCommand([this.position()], this.command, this.sshUsername || undefined, this.sudoPassword || undefined),
      );
      await this.router.navigate(['/actions', queued.action_id]);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.executing.set(false);
    }
  }
}
