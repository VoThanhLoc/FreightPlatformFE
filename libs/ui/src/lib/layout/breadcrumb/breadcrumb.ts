import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRouteSnapshot,
  NavigationEnd,
  Router,
  RouterLink,
} from '@angular/router';
import { filter, map } from 'rxjs';
import { BreadcrumbLabels } from './breadcrumb-labels';

export interface BreadcrumbItem {
  readonly label: string;
  readonly url: string;
}

/** Route `data` key read by {@link Breadcrumb}. */
export const BREADCRUMB_DATA_KEY = 'breadcrumb';

/**
 * Builds the trail from the active route tree. Every route that declares
 * `data: { breadcrumb: 'Label' }` in its own config contributes one item;
 * data inherited from parent routes is ignored.
 */
export function buildBreadcrumbs(
  root: ActivatedRouteSnapshot,
): BreadcrumbItem[] {
  const items: BreadcrumbItem[] = [];
  const segments: string[] = [];

  for (
    let route: ActivatedRouteSnapshot | null = root;
    route;
    route = route.firstChild
  ) {
    segments.push(...route.url.map((segment) => segment.path));
    const label: unknown = route.routeConfig?.data?.[BREADCRUMB_DATA_KEY];
    if (typeof label !== 'string' || label.length === 0) {
      continue;
    }

    const item = { label, url: '/' + segments.join('/') };
    if (items.at(-1)?.url === item.url) {
      items[items.length - 1] = item; // deepest route for the same URL wins
    } else {
      items.push(item);
    }
  }

  return items;
}

@Component({
  selector: 'fp-ui-breadcrumb',
  imports: [RouterLink],
  templateUrl: './breadcrumb.html',
  styleUrl: './breadcrumb.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Breadcrumb {
  private readonly router = inject(Router);

  /** Leading "home" link. Set to `null` to hide it. */
  readonly home = input<BreadcrumbItem | null>({ label: 'Home', url: '/' });

  private readonly labels = inject(BreadcrumbLabels).labels;

  /** The trail from the route configuration (static labels). */
  private readonly trail = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => buildBreadcrumbs(this.router.routerState.snapshot.root)),
    ),
    { initialValue: buildBreadcrumbs(this.router.routerState.snapshot.root) },
  );

  /** The trail with dynamic labels (e.g. an organization's name) where a page published one. */
  protected readonly items = computed(() => {
    const labels = this.labels();
    return this.trail().map((item) => {
      const label = labels.get(item.url);
      return label ? { ...item, label } : item;
    });
  });
}
