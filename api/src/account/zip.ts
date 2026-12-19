/**
 * Minimal deterministic ZIP writer for a single stored entry. The archive is
 * a real ZIP (PKZIP local file + central directory + EOCD) so a browser,
 * Files app or unzip can open the export without a server round trip.
 */
const CRC_TABLE = (() => {
    const table = new Uint32Array(256)
    for (let index = 0; index < 256; index += 1) {
        let value = index
        for (let bit = 0; bit < 8; bit += 1) {
            value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
        }
        table[index] = value >>> 0
    }
    return table
})()

export function crc32(bytes: Uint8Array): number {
    let crc = 0xffffffff
    for (const byte of bytes) {
        crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
    }
    return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date: Date): { time: number; date: number } {
    const year = Math.max(1980, date.getUTCFullYear())
    const dosTime =
        (date.getUTCHours() << 11) |
        (date.getUTCMinutes() << 5) |
        Math.floor(date.getUTCSeconds() / 2)
    const dosDate =
        ((year - 1980) << 9) |
        ((date.getUTCMonth() + 1) << 5) |
        date.getUTCDate()
    return { time: dosTime & 0xffff, date: dosDate & 0xffff }
}

export function createStoredZip(
    entryName: string,
    content: string | Uint8Array,
    timestamp: Date = new Date(),
): Uint8Array {
    const nameBytes = new TextEncoder().encode(entryName)
    const data =
        typeof content === "string" ? new TextEncoder().encode(content) : content
    const checksum = crc32(data)
    const { time, date } = dosDateTime(timestamp)

    const localHeader = new Uint8Array(30 + nameBytes.length)
    const localView = new DataView(localHeader.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 0x0800, true) // UTF-8 names
    localView.setUint16(8, 0, true) // stored
    localView.setUint16(10, time, true)
    localView.setUint16(12, date, true)
    localView.setUint32(14, checksum, true)
    localView.setUint32(18, data.length, true)
    localView.setUint32(22, data.length, true)
    localView.setUint16(26, nameBytes.length, true)
    localView.setUint16(28, 0, true)
    localHeader.set(nameBytes, 30)

    const centralHeader = new Uint8Array(46 + nameBytes.length)
    const centralView = new DataView(centralHeader.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true) // made by
    centralView.setUint16(6, 20, true) // needed
    centralView.setUint16(8, 0x0800, true)
    centralView.setUint16(10, 0, true) // stored
    centralView.setUint16(12, time, true)
    centralView.setUint16(14, date, true)
    centralView.setUint32(16, checksum, true)
    centralView.setUint32(20, data.length, true)
    centralView.setUint32(24, data.length, true)
    centralView.setUint16(28, nameBytes.length, true)
    centralView.setUint16(30, 0, true)
    centralView.setUint16(32, 0, true)
    centralView.setUint16(34, 0, true)
    centralView.setUint16(36, 0, true)
    centralView.setUint32(38, 0, true)
    centralView.setUint32(42, 0, true)
    centralHeader.set(nameBytes, 46)

    const centralOffset = localHeader.length + data.length
    const eocd = new Uint8Array(22)
    const eocdView = new DataView(eocd.buffer)
    eocdView.setUint32(0, 0x06054b50, true)
    eocdView.setUint16(4, 0, true)
    eocdView.setUint16(6, 0, true)
    eocdView.setUint16(8, 1, true)
    eocdView.setUint16(10, 1, true)
    eocdView.setUint32(12, centralHeader.length, true)
    eocdView.setUint32(16, centralOffset, true)
    eocdView.setUint16(20, 0, true)

    const archive = new Uint8Array(
        localHeader.length + data.length + centralHeader.length + eocd.length,
    )
    let offset = 0
    archive.set(localHeader, offset)
    offset += localHeader.length
    archive.set(data, offset)
    offset += data.length
    archive.set(centralHeader, offset)
    offset += centralHeader.length
    archive.set(eocd, offset)
    return archive
}
