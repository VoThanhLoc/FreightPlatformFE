import { Injectable } from '@angular/core';

/**
 * A one-shot "changes saved" notice from the edit page to the detail page it
 * navigates to. Kept in memory only (never in the history state, so neither
 * Back/Forward nor a reload shows it again) and read once.
 */
@Injectable({ providedIn: 'root' })
export class VehicleSavedNotice {
  private vehicleId: string | null = null;

  /** The vehicle `vehicleId` was just saved. */
  set(vehicleId: string): void {
    this.vehicleId = vehicleId;
  }

  /** Whether `vehicleId` was just saved; the notice is gone afterwards. */
  take(vehicleId: string): boolean {
    const saved = this.vehicleId === vehicleId;
    this.vehicleId = null;
    return saved;
  }
}
