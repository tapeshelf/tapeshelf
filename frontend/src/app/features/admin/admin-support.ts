import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import {
  Api,
  type AdminSupportRowDto,
  type SupportPriority,
  type SupportStatus,
  type SupportTopic,
  adminSupportList,
} from '../../api';
import { AdminDeleteComponent } from './admin-delete';
import { AppDatePipe } from '../../shared/pipes/app-date.pipe';
import { AlertComponent } from '../../shared/ui/alert/alert';
import { InputDirective } from '../../shared/ui/field/input.directive';
import { OptionComponent, SelectComponent } from '../../shared/ui/select/select';
import { SpinnerComponent } from '../../shared/ui/spinner/spinner';
import {
  AdminBadgeComponent,
  AdminMoreComponent,
  TABLE,
  TABLE_WRAP,
  TD_BOX,
  TD,
  TH,
  type RowsMode,
  type Tone,
  ADMIN_CHECKS,
  AdminRows,
} from './admin-ui';

export const SUPPORT_STATUSES: SupportStatus[] = ['OPEN', 'WAITING', 'RESOLVED', 'CLOSED'];
export const SUPPORT_PRIORITIES: SupportPriority[] = ['HIGH', 'NORMAL', 'LOW'];
const TOPICS: SupportTopic[] = ['QUESTION', 'BUG', 'ACCOUNT', 'IDEA'];

/** Waiting for support is the admin's move; solved is done; the rest is quiet. */
export function supportTone(status: SupportStatus): Tone {
  return status === 'OPEN' ? 'warn' : status === 'RESOLVED' ? 'ok' : 'muted';
}

export function priorityTone(priority: SupportPriority): Tone {
  return priority === 'HIGH' ? 'bad' : 'muted';
}

interface Query {
  q: string;
  status: SupportStatus | '';
  topic: SupportTopic | '';
  priority: SupportPriority | '';
}

/** Support: tickets waiting for support first, the urgent first, then the rest. */
@Component({
  selector: 'app-admin-support',
  imports: [
    FormsModule,
    RouterLink,
    TranslocoPipe,
    AppDatePipe,
    AlertComponent,
    InputDirective,
    SelectComponent,
    OptionComponent,
    SpinnerComponent,
    AdminBadgeComponent,
    AdminMoreComponent,
    ...ADMIN_CHECKS,
    AdminDeleteComponent,
  ],
  template: `
    <div class="mb-4 flex flex-wrap gap-2">
      <input
        appInput
        type="search"
        maxlength="64"
        class="min-w-56 flex-1"
        [placeholder]="'admin.support.search' | transloco"
        [attr.aria-label]="'admin.support.search' | transloco"
        (input)="search($any($event.target).value)"
        data-testid="admin-support-search"
      />
      <app-select
        class="w-auto"
        [ariaLabel]="'admin.filterLabel.status' | transloco"
        [ngModel]="status()"
        (ngModelChange)="status.set($event)"
      >
        <app-option [value]="''">{{ 'admin.anyStatus' | transloco }}</app-option>
        @for (s of statuses; track s) {
          <app-option [value]="s">{{ 'admin.support.status.' + s | transloco }}</app-option>
        }
      </app-select>
      <app-select
        class="w-auto"
        [ariaLabel]="'admin.support.topic' | transloco"
        [ngModel]="topic()"
        (ngModelChange)="topic.set($event)"
      >
        <app-option [value]="''">{{ 'admin.support.anyTopic' | transloco }}</app-option>
        @for (t of topics; track t) {
          <app-option [value]="t">{{ 'admin.support.topics.' + t | transloco }}</app-option>
        }
      </app-select>
      <app-select
        class="w-auto"
        [ariaLabel]="'admin.support.priority' | transloco"
        [ngModel]="priority()"
        (ngModelChange)="priority.set($event)"
      >
        <app-option [value]="''">{{ 'admin.support.anyPriority' | transloco }}</app-option>
        @for (p of priorities; track p) {
          <app-option [value]="p">{{ 'admin.support.priorities.' + p | transloco }}</app-option>
        }
      </app-select>
    </div>
    @if (rows.error(); as message) {
      <app-alert kind="error">{{ message }}</app-alert>
    } @else if (!rows.loaded()) {
      <div class="flex justify-center py-10 text-muted"><app-spinner /></div>
    } @else {
      <app-admin-delete [sel]="sel" target="support" (changed)="reload()" />
      <div [class]="tableWrap">
        <table [class]="table" data-testid="admin-support-table">
          <thead>
            <tr>
              <th [class]="th" class="w-10"><app-admin-select-all [sel]="sel" /></th>
              <th [class]="th">{{ 'admin.support.subject' | transloco }}</th>
              <th [class]="th">{{ 'admin.support.user' | transloco }}</th>
              <th [class]="th">{{ 'admin.videos.status' | transloco }}</th>
              <th [class]="th">{{ 'admin.support.activity' | transloco }}</th>
            </tr>
          </thead>
          <tbody>
            @for (r of rows.visible(); track r.id) {
              <tr [appAdminRow]="sel" [rowId]="r.id">
                <td [class]="tdBox">
                  <app-admin-check [sel]="sel" [id]="r.id" [label]="r.subject" />
                </td>
                <td [class]="td">
                  <a [routerLink]="[r.id]" class="block max-w-sm hover:underline">
                    <span class="font-mono text-xs text-muted">#{{ r.number }}</span>
                    {{ r.subject }}
                  </a>
                  <span class="label-mono text-muted">{{
                    'admin.support.topics.' + r.topic | transloco
                  }}</span>
                </td>
                <td [class]="td">
                  <a
                    [routerLink]="['/admin/users', r.user.id]"
                    class="font-mono text-xs hover:underline"
                    >&#64;{{ r.user.username }}</a
                  >
                </td>
                <td [class]="td">
                  <span class="flex flex-wrap items-center gap-1">
                    <app-admin-badge [tone]="tone(r.status)">{{
                      'admin.support.status.' + r.status | transloco
                    }}</app-admin-badge>
                    @if (r.priority !== 'NORMAL') {
                      <app-admin-badge [tone]="priorityTone(r.priority)">{{
                        'admin.support.priorities.' + r.priority | transloco
                      }}</app-admin-badge>
                    }
                    @if (r.helped !== null) {
                      <span class="font-mono text-xs text-muted">{{
                        (r.helped ? 'admin.support.helped' : 'admin.support.notHelped') | transloco
                      }}</span>
                    }
                  </span>
                </td>
                <td [class]="td" class="whitespace-nowrap">
                  {{ r.activityAt | appDate: 'short' }}
                  <span class="block font-mono text-xs text-muted">{{
                    'admin.support.messages' | transloco: { count: r.messages }
                  }}</span>
                </td>
              </tr>
            } @empty {
              <tr>
                <td [class]="td" colspan="5" class="py-8 text-center text-muted">
                  {{ 'admin.nothing' | transloco }}
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <app-admin-more [total]="rows.total()" [count]="rows.visible().length" [load]="more" />
    }
  `,
})
export class AdminSupportPage {
  private readonly api = inject(Api);
  private readonly t = inject(TranslocoService);

  protected readonly statuses = SUPPORT_STATUSES;
  protected readonly topics = TOPICS;
  protected readonly priorities = SUPPORT_PRIORITIES;
  protected readonly q = signal('');
  protected readonly status = signal<SupportStatus | ''>('');
  protected readonly topic = signal<SupportTopic | ''>('');
  protected readonly priority = signal<SupportPriority | ''>('');
  protected readonly rows = new AdminRows<AdminSupportRowDto>(this.t, () =>
    this.load(this.query(), 'all'),
  );
  protected readonly sel = this.rows.selection;
  protected readonly tone = supportTone;
  protected readonly priorityTone = priorityTone;
  protected readonly tdBox = TD_BOX;
  protected readonly tableWrap = TABLE_WRAP;
  protected readonly table = TABLE;
  protected readonly th = TH;
  protected readonly td = TD;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(() => {
      const query = this.query();
      untracked(() => void this.load(query, 'fresh'));
    });
  }

  protected reload(): void {
    void this.load(this.query(), 'again');
  }

  /** The next rows, as the end of the table comes near. */
  protected readonly more = () => this.load(this.query(), 'more');

  protected search(q: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.q.set(q.trim().replace(/^@/, '')), 300);
  }

  private query(): Query {
    return { q: this.q(), status: this.status(), topic: this.topic(), priority: this.priority() };
  }

  private async load(query: Query, mode: RowsMode): Promise<void> {
    await this.rows.load(mode, (offset, limit) =>
      this.api.invoke(adminSupportList, {
        q: query.q || undefined,
        status: query.status || undefined,
        topic: query.topic || undefined,
        priority: query.priority || undefined,
        offset,
        limit,
      }),
    );
  }
}
