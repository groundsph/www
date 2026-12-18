import type { StorageProvider } from "@/utils/storage/types"
import { getStorageProvider } from "@/utils/storage/factory"

export type MediaObjectStorage = Pick<
    StorageProvider,
    | "createPresignedUploadUrl"
    | "head"
    | "readPrefix"
    | "upload"
    | "delete"
    | "getPublicUrl"
>

export async function getDefaultMediaStorage(): Promise<MediaObjectStorage> {
    return await getStorageProvider()
}
