import { ApiError } from "../contract/errors"
import { isStaffRole, type Viewer } from "./types"

/**
 * The resource being accessed and the owner ids recorded on its cafe.
 * Inventory item operations resolve the item's own cafe first and pass that
 * cafe's owners, so an item identifier cannot be used against another cafe.
 */
export type OwnedResourceKind = "cafe" | "inventory_item"

export interface OwnedResource {
    kind: OwnedResourceKind
    ownerIds: readonly string[] | null | undefined
}

/**
 * The single ownership guard for owner-facing resources.
 *
 * Staff (admin or moderator) may manage any resource; otherwise the caller
 * must be listed in the resource's cafe `owner_ids`. A failed check is a 403,
 * while a missing resource is resolved as 404 before this guard runs.
 */
export function assertOwnership(viewer: Viewer, resource: OwnedResource): void {
    if (isStaffRole(viewer.role)) return
    const owners = resource.ownerIds ?? []
    if (owners.includes(viewer.id)) return
    throw new ApiError("forbidden", {
        message: "You do not have permission to manage this resource.",
        details: { resource: resource.kind },
    })
}

export function canManageResource(viewer: Viewer, resource: OwnedResource): boolean {
    if (isStaffRole(viewer.role)) return true
    return (resource.ownerIds ?? []).includes(viewer.id)
}
