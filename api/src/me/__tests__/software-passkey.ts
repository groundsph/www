import { createHash, randomBytes, sign, type KeyObject } from "node:crypto"

type Cbor = number | string | Uint8Array | Map<number | string, Cbor>

function head(major: number, length: number): Buffer {
    if (length < 24) return Buffer.from([(major << 5) | length])
    if (length < 256) return Buffer.from([(major << 5) | 24, length])
    return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff])
}

function cbor(value: Cbor): Buffer {
    if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value)
    if (typeof value === "string") {
        return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)])
    }
    if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value])
    return Buffer.concat([
        head(5, value.size),
        ...[...value].flatMap(([key, item]) => [cbor(key), cbor(item)]),
    ])
}

/** A WebAuthn registration response with "none" attestation, as a device would build it. */
export function softwarePasskey(input: {
    challenge: string
    rpId: string
    origin: string
    keys: { publicKey: KeyObject }
}) {
    const { x, y } = input.keys.publicKey.export({ format: "jwk" })
    const credentialId = randomBytes(32)
    const publicKey = cbor(
        new Map<number, Cbor>([
            [1, 2],
            [3, -7],
            [-1, 1],
            [-2, Buffer.from(x!, "base64url")],
            [-3, Buffer.from(y!, "base64url")],
        ]),
    )
    const authData = Buffer.concat([
        createHash("sha256").update(input.rpId).digest(),
        Buffer.from([0x45, 0, 0, 0, 0]), // user present, verified, credential attached
        Buffer.alloc(16),
        Buffer.from([0, credentialId.length]),
        credentialId,
        publicKey,
    ])
    const clientData = JSON.stringify({
        type: "webauthn.create",
        challenge: input.challenge,
        origin: input.origin,
    })
    const id = credentialId.toString("base64url")
    return {
        id,
        rawId: id,
        type: "public-key",
        clientExtensionResults: {},
        response: {
            clientDataJSON: Buffer.from(clientData).toString("base64url"),
            attestationObject: cbor(
                new Map<string, Cbor>([
                    ["fmt", "none"],
                    ["attStmt", new Map()],
                    ["authData", authData],
                ]),
            ).toString("base64url"),
            transports: ["internal"],
        },
    }
}

/** A WebAuthn authentication response signed by a registered software passkey. */
export function softwareAssertion(input: {
    challenge: string
    rpId: string
    origin: string
    credentialId: string
    privateKey: KeyObject
}) {
    const authData = Buffer.concat([
        createHash("sha256").update(input.rpId).digest(),
        Buffer.from([0x05, 0, 0, 0, 0]), // user present, verified
    ])
    const clientData = Buffer.from(
        JSON.stringify({ type: "webauthn.get", challenge: input.challenge, origin: input.origin }),
    )
    const signature = sign(
        "sha256",
        Buffer.concat([authData, createHash("sha256").update(clientData).digest()]),
        input.privateKey,
    )
    return {
        id: input.credentialId,
        rawId: input.credentialId,
        type: "public-key",
        clientExtensionResults: {},
        response: {
            clientDataJSON: clientData.toString("base64url"),
            authenticatorData: authData.toString("base64url"),
            signature: signature.toString("base64url"),
        },
    }
}
