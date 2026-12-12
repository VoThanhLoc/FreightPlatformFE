import { ActivatedRoute } from '@angular/router';

/**
 * The `:organizationId` route above `route`: the organization's breadcrumb
 * item, whose label shows the organization's name. Falls back to `route`.
 */
export function organizationRouteOf(route: ActivatedRoute): ActivatedRoute {
  for (let r: ActivatedRoute | null = route; r; r = r.parent) {
    if (r.routeConfig?.path?.endsWith(':organizationId')) {
      return r;
    }
  }
  return route;
}
