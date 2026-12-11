import {
  Directive,
  effect,
  inject,
  input,
  TemplateRef,
  ViewContainerRef,
} from '@angular/core';
import { AccessRequirement } from './access';
import { AccessControl } from './access-control';

/**
 * Renders its template only when the requirement is met, and updates when the
 * session or active organization changes. Hides UI only; the API still
 * authorizes every request.
 *
 * ```html
 * <button *fpPermIfAllowed="{ organizationPermissions: [perms.MemberManage] }; else readOnly">…</button>
 * ```
 */
@Directive({ selector: '[fpPermIfAllowed]' })
export class IfAllowed {
  private readonly accessControl = inject(AccessControl);
  private readonly template = inject(TemplateRef<unknown>);
  private readonly container = inject(ViewContainerRef);

  readonly fpPermIfAllowed = input.required<AccessRequirement>();
  readonly fpPermIfAllowedElse = input<TemplateRef<unknown> | null>(null);

  private rendered: TemplateRef<unknown> | null = null;

  constructor() {
    effect(() => {
      const next = this.accessControl.can(this.fpPermIfAllowed())
        ? this.template
        : this.fpPermIfAllowedElse();
      if (next === this.rendered) {
        return;
      }
      this.container.clear();
      if (next) {
        this.container.createEmbeddedView(next);
      }
      this.rendered = next;
    });
  }
}
