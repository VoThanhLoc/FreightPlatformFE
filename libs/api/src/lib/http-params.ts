import { HttpParams } from '@angular/common/http';

/** One URL path segment; ids and codes can never add path segments. */
export function segment(value: string): string {
  return encodeURIComponent(value);
}

/** Query parameters, leaving out the ones that are not set (`0` is kept). */
export function query(
  values: Readonly<Record<string, string | number | undefined | null>>,
): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') {
      params = params.set(key, value);
    }
  }
  return params;
}
