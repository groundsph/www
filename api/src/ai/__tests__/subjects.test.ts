import { describe, expect, test } from "bun:test"
import { resolveAiCaller } from "../subjects"

describe("AI caller resolution", () => {
    test("anonymous callers are keyed by CF-Connecting-IP and never by X-Forwarded-For", () => {
        const withCf = new Request("http://localhost/v1/ai/chat/usage", {
            headers: {
                "cf-connecting-ip": "198.51.100.24",
                "x-forwarded-for": "203.0.113.9, 10.0.0.1",
            },
        })
        expect(resolveAiCaller(withCf, null)).toMatchObject({
            subjectType: "ip",
            subjectId: "198.51.100.24",
            key: "ip:198.51.100.24",
        })

        const forwardedOnly = new Request("http://localhost/v1/ai/chat/usage", {
            headers: { "x-forwarded-for": "203.0.113.9" },
        })
        expect(resolveAiCaller(forwardedOnly, null)).toMatchObject({
            subjectType: "ip",
            subjectId: "unknown",
            key: "ip:unknown",
        })
    })

    test("a device header takes precedence over the IP", () => {
        const request = new Request("http://localhost/v1/ai/chat/usage", {
            headers: {
                "x-device-id": "device-123",
                "cf-connecting-ip": "198.51.100.24",
            },
        })
        expect(resolveAiCaller(request, null)).toMatchObject({
            subjectType: "device",
            subjectId: "device-123",
            key: "device:device-123",
        })
    })
})
