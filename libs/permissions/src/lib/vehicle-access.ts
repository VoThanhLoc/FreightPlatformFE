import { Vehicle } from '@freight-platform/models';

/**
 * Whether the vehicle's `permissions`, as the API listed them for the signed-in
 * caller, hold every one of `permissions` (at least one must be asked for).
 *
 * Only for deciding which controls to show: the API authorizes every request
 * itself. Nothing is inferred from `relation`, organization roles or the
 * vehicle's status, and a response without a `permissions` array (an older
 * API, or a malformed answer) allows nothing.
 *
 * Operations combine it with the vehicle's state; for later steps:
 * - edit, activate/deactivate: `VEHICLE.MANAGE`, not `DECOMMISSIONED`;
 * - decommission: `OWNERSHIP.MANAGE` (not `VEHICLE.MANAGE`), not `DECOMMISSIONED`;
 * - create an agreement: `AGREEMENT.MANAGE` and ownership `VERIFIED`;
 * - claim, transfer or withdraw ownership: `OWNERSHIP.MANAGE` (the API adds
 *   its own state rules); there is no ownership read code: the current
 *   ownership needs `VEHICLE.READ`, the history the managing party's
 *   `VEHICLE.READ`, which the list cannot tell apart from an operator's;
 * - an operator terminating its own agreement is decided per agreement by the
 *   API and is never listed here.
 */
export function vehicleAllows(
  vehicle: Pick<Vehicle, 'permissions'> | null | undefined,
  ...permissions: readonly string[]
): boolean {
  const held: unknown = vehicle?.permissions;
  return (
    Array.isArray(held) &&
    permissions.length > 0 &&
    permissions.every((permission) => held.includes(permission))
  );
}
