import { describe, expect, test } from "bun:test"
import { getChatSystemPrompt } from "../tool-definitions"

describe("Marble Voice prompt (spec Voice paragraph)", () => {
    for (const model of [undefined, "gpt-4o-mini"]) {
        test(`follows the Voice rules with model=${model ?? "default"}`, () => {
            const prompt = getChatSystemPrompt(model)
            expect(prompt).toContain("You are Marble, the friendly and knowledgeable cafe guide for GroundsPH")
            for (const phrase of [
                "playful, warm coffee buddy",
                "Open with a short reaction",
                "one clear pick with the reason",
                "at most two others",
                "contractions",
                "plain Philippine English",
                "No emoji",
                "Hallmarks",
                "Never invent a cafe, price, rating or opening time",
            ]) {
                expect(prompt).toContain(phrase)
            }
            expect(prompt).toContain(
                "Ooh, laptop day! KAPE KUP BUDDY CAFE is my first pick: open 24 hours, tagged quiet, and there's parking.",
            )
            expect(prompt).toContain("Freshly brewed and feeling great! What are we sipping today?")
            expect(prompt).toContain("No luck in Bislig yet. Surigao City is closest, and it has 17 cafes.")
            expect(prompt).not.toContain("\u2014")
            expect(prompt).not.toContain("\u2013")
        })
    }
})
