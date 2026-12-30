import { Component, Directive, computed, input, signal } from '@angular/core';
import { TranslocoPipe, type TranslocoService } from '@jsverse/transloco';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';

import { type AdminBulkResultDto } from '../../api';
import { RowSelection } from '../../shared/selection/row-selection';
import { toApiError } from '../../core/api/api-error';
import { AutoMoreComponent } from '../../shared/ui/auto-more/auto-more';

/** Table look shared by every admin list: ink frame, mono headers, quiet row rules. */
export const TABLE_WRAP = 'overflow-x-auto rounded-lg border-2 border-line bg-surface';
export const TABLE = 'w-full min-w-[640px] border-collapse text-left text-sm';
export const TH = 'label-mono border-b-2 border-line bg-shelf/60 px-3 py-2 font-normal text-ink';
export const TD = 'border-b border-line/10 px-3 py-2.5 align-middle';
/** The narrow first column with the row's box. */
export const TD_BOX = 'border-b border-line/10 w-10 px-3 py-2.5 align-middle';
export const PAGE = 30;
/** The most rows the API gives in one answer. */
const MOST = 100;

export type RowsMode = 'fresh' | 'more' | 'again' | 'all';

interface Rows<T> {
  items: T[];
  total: number;
}

export class AdminSelection extends RowSelection {
  readonly selecting = signal(false);
  readonly remaining = computed(() => this.hasMore());

  constructor(
    order: () => readonly string[],
    private readonly hasMore = () => false,
    private readonly loadAll?: () => Promise<void>,
  ) {
    super(order);
  }

  toggle(on: boolean): void {
    if (on && this.remaining()) void this.loadAll?.();
    else this.toggleAll(on);
  }
}

/** One filtered list and its selection. A newer query invalidates in-flight scrolls and select-all. */
export class AdminRows<T extends { id: string }> {
  readonly items = signal<T[]>([]);
  // Select-all needs the entire snapshot, but render rows and thumbnails only as the admin scrolls.
  private readonly shown = signal(0);
  readonly visible = computed(() => this.items().slice(0, this.shown()));
  readonly total = signal(0);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly selection: AdminSelection;
  private generation = 0;

  constructor(
    private readonly t: TranslocoService,
    loadAll: () => Promise<void>,
    eligible: (row: T) => boolean = () => true,
  ) {
    this.selection = new AdminSelection(
      () =>
        this.items()
          .filter(eligible)
          .map((row) => row.id),
      () => this.items().length < this.total(),
      loadAll,
    );
  }

  async load<P extends Rows<T>>(
    mode: RowsMode,
    fetch: (offset: number, limit: number) => Promise<P>,
    size = PAGE,
  ): Promise<P | undefined> {
    if (mode === 'more' && (!this.loaded() || this.selection.selecting())) return;
    if (mode === 'more' && this.shown() < this.items().length) {
      this.shown.update((n) => Math.min(n + size, this.items().length));
      return;
    }
    const generation = mode === 'more' ? this.generation : ++this.generation;
    if (mode === 'fresh') {
      this.loaded.set(false);
      this.selection.clear();
    }
    this.selection.selecting.set(mode === 'all');
    this.error.set(null);
    const loaded = this.items();
    const want =
      mode === 'all' ? this.total() : mode === 'again' ? Math.max(size, this.shown()) : size;
    const rows = new Map((mode === 'more' ? loaded : []).map((row) => [row.id, row]));
    let offset = rows.size;
    try {
      let page: P;
      do {
        page = await fetch(offset, Math.min(MOST, mode === 'more' ? size : want - offset));
        if (generation !== this.generation) return;
        for (const row of page.items) rows.set(row.id, row);
        offset += page.items.length;
      } while (mode !== 'more' && page.items.length && offset < Math.min(want, page.total));
      this.shown.set(mode === 'all' ? Math.min(this.shown(), rows.size) : rows.size);
      this.items.set([...rows.values()]);
      this.total.set(page.total);
      if (mode === 'all') this.selection.toggleAll(true);
      else this.selection.prune();
      this.loaded.set(true);
      return page;
    } catch (e) {
      if (generation !== this.generation) return;
      if (mode === 'more') throw e;
      this.error.set(apiMessage(e, this.t));
      return undefined;
    } finally {
      if (generation === this.generation) this.selection.selecting.set(false);
    }
  }
}

/** The API limits mutations to 100 IDs. Only send the IDs the admin confirmed. */
export async function inBatches(
  ids: string[],
  run: (batch: string[]) => Promise<AdminBulkResultDto & { bytes?: number }>,
  size = MOST,
) {
  const result = { done: 0, skipped: [] as string[], bytes: 0 };
  for (let i = 0; i < ids.length; i += size) {
    const part = await run(ids.slice(i, i + size));
    result.done += part.done;
    result.skipped.push(...part.skipped);
    result.bytes += part.bytes ?? 0;
  }
  return result;
}

@Component({
  selector: 'app-admin-select-all',
  imports: [TranslocoPipe],
  template: `
    <label class="inline-flex cursor-pointer items-center gap-2">
      <input
        type="checkbox"
        [checked]="sel().all() && !sel().remaining()"
        [indeterminate]="sel().count() > 0 && (sel().some() || sel().remaining())"
        [disabled]="sel().selecting() || (!sel().remaining() && !sel().eligible().size)"
        (change)="sel().toggle($any($event.target).checked)"
        [attr.aria-label]="'admin.bulk.selectAll' | transloco"
        [title]="'admin.bulk.selectAll' | transloco"
        data-testid="select-all" /><ng-content
    /></label>
  `,
})
export class AdminSelectAllComponent {
  readonly sel = input.required<AdminSelection>();
}

@Directive({
  selector: '[appAdminRow]',
  host: {
    '[class.bg-accent-soft]': 'appAdminRow().has(rowId())',
    '[class.hover:bg-surface-2]': '!appAdminRow().has(rowId())',
    '(mousedown)': 'appAdminRow().mousedown($event)',
    '(click)': 'click($event)',
  },
})
export class AdminRowDirective {
  readonly appAdminRow = input.required<AdminSelection>();
  readonly rowId = input.required<string>();
  protected click(event: MouseEvent): void {
    if (
      this.appAdminRow().selecting() ||
      (event.target as HTMLElement).closest('button, input, textarea, select')
    )
      return;
    this.appAdminRow().row(this.rowId(), event);
  }
}

@Component({
  selector: 'app-admin-check',
  template: `
    <input
      type="checkbox"
      [checked]="sel().has(id())"
      [disabled]="sel().selecting() || !sel().eligible().has(id())"
      (click)="sel().box(id(), $event)"
      [attr.aria-label]="label()"
      data-testid="row-select"
    />
  `,
})
export class AdminCheckComponent {
  readonly sel = input.required<AdminSelection>();
  readonly id = input.required<string>();
  readonly label = input.required<string>();
}

export const ADMIN_CHECKS = [
  AdminSelectAllComponent,
  AdminCheckComponent,
  AdminRowDirective,
] as const;

/** The backend's localized message, or the generic one. */
export function apiMessage(e: unknown, t: TranslocoService): string {
  return toApiError(e).message || t.translate('errors.unknown');
}

export type Tone = 'ok' | 'warn' | 'bad' | 'muted' | 'accent';

const TONES: Record<Tone, string> = {
  ok: 'bg-success/15 text-success',
  warn: 'bg-warning/15 text-warning',
  bad: 'bg-danger/15 text-danger',
  muted: 'bg-surface-3 text-muted',
  accent: 'bg-accent text-accent-fg',
};

/** Small mono status chip. */
@Component({
  selector: 'app-admin-badge',
  host: { class: 'inline-flex' },
  template: `<span class="label-mono rounded-sm px-1.5 py-0.5 whitespace-nowrap" [class]="classes()"
    ><ng-content
  /></span>`,
})
export class AdminBadgeComponent {
  readonly tone = input<Tone>('muted');
  protected readonly classes = computed(() => TONES[this.tone()]);
}

/** Status → tone for the chips (users, videos, reports, requests). */
export function toneOf(status: string): Tone {
  switch (status) {
    case 'ACTIVE':
    case 'READY':
    case 'RESOLVED':
    case 'ACCEPTED':
      return 'ok';
    case 'OPEN':
    case 'QUEUED':
    case 'PROCESSING':
      return 'warn';
    case 'BANNED':
    case 'FAILED':
    case 'DELETED':
    case 'BLOCKED':
      return 'bad';
    default:
      return 'muted';
  }
}

/** Under an admin table: "1–60 of 125", and the next rows as its end comes near. */
@Component({
  selector: 'app-admin-more',
  imports: [TranslocoPipe, AutoMoreComponent],
  template: `
    @if (total() > 0) {
      <div class="mt-3 flex justify-end font-mono text-xs text-muted">
        {{ 'admin.pager' | transloco: { from: 1, to: count(), total: total() } }}
      </div>
    }
    <app-auto-more [more]="count() < total()" [count]="count()" [load]="load()" />
  `,
})
export class AdminMoreComponent {
  readonly total = input.required<number>();
  readonly count = input.required<number>();
  readonly load = input.required<() => Promise<unknown>>();
}

/**
 * Above a table whose rows can be ticked: how many are and what can be done with
 * them, or, while none is, how to tick them. Its height does not change, so the table stays put.
 */
@Component({
  selector: 'app-admin-selection-bar',
  imports: [TranslocoPipe, NgIcon],
  providers: [provideIcons({ lucideX })],
  template: `
    <div
      class="mb-3 flex min-h-12 flex-wrap items-center gap-2 rounded-lg border-2 px-3 py-1.5"
      [class]="count() ? 'border-line bg-shelf' : 'border-dashed border-line/25'"
      data-testid="selection-bar"
    >
      @if (sel().selecting()) {
        <span role="status">{{ 'admin.bulk.selecting' | transloco }}</span>
      } @else if (count()) {
        <span class="label-mono mr-1" data-testid="selection-count">{{
          (videos() ? 'admin.bulk.selected' : 'admin.bulk.rows') | transloco: { count: count() }
        }}</span>
        <ng-content />
        <button
          type="button"
          class="ml-auto flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-surface-3 hover:text-text"
          [attr.aria-label]="'admin.bulk.clear' | transloco"
          [title]="'admin.bulk.clear' | transloco"
          (click)="sel().clear()"
        >
          <ng-icon name="lucideX" size="16" />
        </button>
      } @else {
        <span class="text-xs text-muted">{{
          (videos() ? 'admin.bulk.videoHint' : 'admin.bulk.hint') | transloco
        }}</span>
      }
    </div>
  `,
})
export class AdminSelectionBarComponent {
  readonly sel = input.required<AdminSelection>();
  readonly videos = input(false);
  protected readonly count = computed(() => this.sel().count());
}
