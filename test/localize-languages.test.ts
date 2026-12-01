import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { localize } from "../src/localize/localize";

const LANGUAGES_DIR = join(__dirname, "../src/localize/languages");
const languageFiles = readdirSync(LANGUAGES_DIR).filter(file => file.endsWith(".json"));

describe("translations", () => {
    // `lv.json` shipped for years without being registered, so Latvian users silently got English.
    it.each(languageFiles)("%s is registered and used for its language", file => {
        const lang = file.replace(/\.json$/, "");
        const translations = JSON.parse(readFileSync(join(LANGUAGES_DIR, file), "utf8"));

        expect(localize("common.version", lang)).toBe(translations.common.version);
        expect(localize("common.description", lang)).toBe(translations.common.description);
    });
});

/**
 * The keys an object in `text` repeats, as `path.key`. `JSON.parse` keeps the last of two equal
 * keys and says nothing, so a translation pasted in twice replaces the first one silently.
 */
function duplicateKeys(text: string): string[] {
    const duplicates: string[] = [];
    let index = 0;
    const skipSpace = (): void => {
        while (/\s/.test(text[index] ?? "")) index++;
    };
    const readString = (): string => {
        const start = index;
        index++;
        while (text[index] !== '"') index += text[index] === "\\" ? 2 : 1;
        index++;
        return JSON.parse(text.slice(start, index)) as string;
    };
    const readValue = (path: string): void => {
        skipSpace();
        const char = text[index];
        if (char === "{") {
            index++;
            const seen = new Set<string>();
            skipSpace();
            if (text[index] === "}") {
                index++;
                return;
            }
            for (;;) {
                skipSpace();
                const key = readString();
                const keyPath = path ? `${path}.${key}` : key;
                if (seen.has(key)) duplicates.push(keyPath);
                seen.add(key);
                skipSpace();
                index++; // ":"
                readValue(keyPath);
                skipSpace();
                if (text[index++] === "}") return;
            }
        }
        if (char === "[") {
            index++;
            skipSpace();
            if (text[index] === "]") {
                index++;
                return;
            }
            for (let item = 0; ; item++) {
                readValue(`${path}[${item}]`);
                skipSpace();
                if (text[index++] === "]") return;
            }
        }
        if (char === '"') {
            readString();
            return;
        }
        while (index < text.length && !/[\s,}\]]/.test(text[index])) index++;
    };
    readValue("");
    return duplicates;
}

describe("translation files", () => {
    it("finds a repeated key, nested or not", () => {
        expect(duplicateKeys('{"a": {"b": 1, "c": [{"d": 1, "d": 2}], "b": "x\\"}"}, "e": []}')).toEqual([
            "a.c[0].d",
            "a.b",
        ]);
        expect(duplicateKeys('{"a": {"b": 1}, "c": {"b": 2}}')).toEqual([]);
    });

    // `fr.json` carried `cleaning_mode` and `mop_wash_level` twice: the first `mop_wash_level` was a
    // different (wrong) translation, and nothing showed which one French users got.
    it.each(languageFiles)("%s has no repeated key", file => {
        expect(duplicateKeys(readFileSync(join(LANGUAGES_DIR, file), "utf8"))).toEqual([]);
    });
});
