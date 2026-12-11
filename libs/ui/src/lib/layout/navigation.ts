/** A single link in the application sidebar. */
export interface NavItem {
  readonly label: string;
  /** Absolute router path, e.g. `/vehicles`. */
  readonly route: string;
  /** PrimeIcons class list, e.g. `pi pi-truck`. */
  readonly icon: string;
}

/** A titled group of sidebar links. */
export interface NavSection {
  readonly label?: string;
  readonly items: readonly NavItem[];
}
