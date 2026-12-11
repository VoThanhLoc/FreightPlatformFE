import {
  DestroyRef,
  effect,
  inject,
  Injectable,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  ActivatedRouteSnapshot,
  NavigationEnd,
  Router,
} from '@angular/router';
import { filter, map } from 'rxjs';

/**
 * Labels that replace a breadcrumb's static `data.breadcrumb` text for one
 * concrete URL, e.g. an organization's name for `/organizations/0193…`.
 *
 * The page that already loads the entity publishes its name here (see
 * {@link bindBreadcrumbLabel}); the breadcrumb never fetches anything. A label
 * belongs to its exact URL, so it can never show on another entity's page, and
 * the static text is shown while there is none (loading or failed).
 */
@Injectable({ providedIn: 'root' })
export class BreadcrumbLabels {
  private readonly entries = signal<ReadonlyMap<string, string>>(new Map());

  /** URL (as the breadcrumb builds it, e.g. `/organizations/42`) → label. */
  readonly labels = this.entries.asReadonly();

  set(url: string, label: string): void {
    this.entries.update((entries) => new Map(entries).set(url, label));
  }

  delete(url: string): void {
    if (this.entries().has(url)) {
      this.entries.update((entries) => {
        const next = new Map(entries);
        next.delete(url);
        return next;
      });
    }
  }

  /** Drops every label, e.g. when the signed-in user changes. */
  clear(): void {
    if (this.entries().size > 0) {
      this.entries.set(new Map());
    }
  }
}

/** The URL of a route as the breadcrumb builds it: `/` + every segment from the root. */
export function breadcrumbUrlOf(route: ActivatedRouteSnapshot): string {
  return (
    '/' +
    route.pathFromRoot
      .flatMap((r) => r.url.map((segment) => segment.path))
      .join('/')
  );
}

/**
 * Shows `label()` as the breadcrumb text of the calling routed component's
 * route (its `data.breadcrumb` stays the fallback). Call it in the
 * component's injection context, with a signal of the name it already loaded;
 * return `null` while loading, after a failure and when the data is reset
 * (e.g. on a user switch) so the static text shows instead. The label follows
 * route-parameter changes and is removed when the component is destroyed.
 */
export function bindBreadcrumbLabel(
  label: () => string | null | undefined,
  route: ActivatedRoute = inject(ActivatedRoute),
): void {
  const labels = inject(BreadcrumbLabels);
  const router = inject(Router);
  const url = toSignal(
    router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => breadcrumbUrlOf(route.snapshot)),
    ),
    { initialValue: breadcrumbUrlOf(route.snapshot) },
  );

  let published: string | null = null;
  const release = () => {
    if (published !== null) {
      labels.delete(published);
      published = null;
    }
  };

  effect(() => {
    const key = url();
    const text = label();
    untracked(() => {
      release();
      if (text) {
        labels.set(key, text);
        published = key;
      }
    });
  });
  inject(DestroyRef).onDestroy(release);
}
