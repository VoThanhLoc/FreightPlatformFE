import {
  Directive,
  effect,
  inject,
  input,
  TemplateRef,
  ViewContainerRef,
} from '@angular/core';
import { AccessRequirement, OrganizationScope } from './access';
import { AccessControl } from './access-control';

/**
 * Like `*fpPermIfAllowed`, but against the organization a page shows rather
 * than the active one. Pass the organization loaded for the page; while it is
 * `null` (loading, or not a member) organization requirements are not met.
 * Hides UI only; the API still authorizes every request.
 *
 * ```html
 * <button *fpPermIfOrganizationAllowed="{ organizationPermissions: [perms.OrganizationUpdate] }; in: organization(); else readOnly">…</button>
 * ```
 */
@Directive({ selector: '[fpPermIfOrganizationAllowed]' })
export class IfOrganizationAllowed {
  private readonly accessControl = inject(AccessControl);
  private readonly template = inject(TemplateRef<unknown>);
  private readonly container = inject(ViewContainerRef);

  readonly fpPermIfOrganizationAllowed = input.required<AccessRequirement>();
  /** The organization being viewed (required, so it can never fall back to the active one). */
  readonly fpPermIfOrganizationAllowedIn =
    input.required<OrganizationScope | null>();
  readonly fpPermIfOrganizationAllowedElse = input<TemplateRef<unknown> | null>(
    null,
  );

  private rendered: TemplateRef<unknown> | null = null;

  constructor() {
    effect(() => {
      const next = this.accessControl.canFor(
        this.fpPermIfOrganizationAllowedIn(),
        this.fpPermIfOrganizationAllowed(),
      )
        ? this.template
        : this.fpPermIfOrganizationAllowedElse();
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
