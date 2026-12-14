import { HttpParameterCodec, HttpParams } from '@angular/common/http';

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

/**
 * Encodes every reserved character, `+` included. Angular's default codec
 * leaves `+` as it is, which the API reads as a space: an E.164 number
 * (`+84…`) would arrive as ` 84…` and be refused.
 */
const STRICT_CODEC: HttpParameterCodec = {
  encodeKey: (key) => encodeURIComponent(key),
  encodeValue: (value) => encodeURIComponent(value),
  decodeKey: (key) => decodeURIComponent(key),
  decodeValue: (value) => decodeURIComponent(value),
};

/** Like `query`, with every reserved character of each value encoded. */
export function strictQuery(
  values: Readonly<Record<string, string | number | undefined | null>>,
): HttpParams {
  let params = new HttpParams({ encoder: STRICT_CODEC });
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') {
      params = params.set(key, value);
    }
  }
  return params;
}
