import { Component, inject, input, output, signal } from '@angular/core';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { Api, type AdminDeleteRowsDto, adminDeleteRows } from '../../api';
import { ButtonDirective } from '../../shared/ui/button/button.directive';
import { ConfirmService } from '../../shared/ui/confirm/confirm-dialog';
import { PromptService } from '../../shared/ui/prompt/prompt-dialog';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { AdminCounters } from './admin-layout';
import { type AdminSelection, AdminSelectionBarComponent, apiMessage, inBatches } from './admin-ui';

@Component({
  selector: 'app-admin-delete',
  imports: [AdminSelectionBarComponent, TranslocoPipe, ButtonDirective],
  template: `
    <app-admin-selection-bar [sel]="sel()">
      <button
        type="button"
        appButton
        variant="danger"
        size="sm"
        [disabled]="busy()"
        (click)="remove()"
        data-testid="bulk-delete"
      >
        {{ (target() === 'sessions' ? 'admin.bulk.revoke' : 'admin.bulk.delete') | transloco }}
      </button>
    </app-admin-selection-bar>
  `,
})
export class AdminDeleteComponent {
  readonly sel = input.required<AdminSelection>();
  readonly target = input.required<AdminDeleteRowsDto['target']>();
  readonly userId = input<string>();
  readonly changed = output<void>();
  protected readonly busy = signal(false);
  private readonly api = inject(Api);
  private readonly t = inject(TranslocoService);
  private readonly confirm = inject(ConfirmService);
  private readonly prompt = inject(PromptService);
  private readonly toast = inject(ToastService);
  private readonly counters = inject(AdminCounters);

  protected async remove(): Promise<void> {
    const sel = this.sel();
    const ids = [...sel.ids()];
    const target = this.target();
    const userId = this.userId();
    if (!ids.length || this.busy()) return;
    const options = {
      title: this.t.translate('admin.bulk.title.' + target, { count: ids.length }),
      message: this.t.translate('admin.bulk.text.' + target),
      confirmLabel: this.t.translate(
        target === 'sessions' ? 'admin.bulk.revoke' : 'admin.bulk.delete',
      ),
      danger: true,
    };
    const ok =
      target === 'users' || target === 'audit'
        ? (await this.prompt.prompt({
            ...options,
            label: this.t.translate('admin.bulk.typeCount', { count: ids.length }),
            expect: String(ids.length),
          })) !== null
        : await this.confirm.confirm(options);
    if (
      !ok ||
      userId !== this.userId() ||
      ids.length !== sel.count() ||
      !ids.every((id) => sel.has(id))
    )
      return;
    this.busy.set(true);
    try {
      const result = await inBatches(
        ids,
        (batch) => this.api.invoke(adminDeleteRows, { body: { target, ids: batch, userId } }),
        target === 'users' ? 10 : 100,
      );
      if (result.done)
        this.toast.success(this.t.translate('admin.bulk.done', { count: result.done }));
      if (result.skipped.length)
        this.toast.error(this.t.translate('admin.bulk.omitted', { count: result.skipped.length }));
    } catch (e) {
      this.toast.error(apiMessage(e, this.t));
    } finally {
      this.busy.set(false);
      sel.clear();
      this.changed.emit();
      if (target === 'reports' || target === 'support') void this.counters.refresh();
    }
  }
}
