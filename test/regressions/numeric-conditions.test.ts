import { describe, expect, it } from "vitest";

import { isConditionMet } from "../../src/utils";
import type { ConditionConfig } from "../../src/types/types";
import { fixtureHass, loadSyntheticFixture, withState } from "../harness";

/**
 * Issue #156: colour rules (and every other `conditions` list) need Home Assistant's numeric
 * comparisons, `above` and `below`, as in its `numeric_state` condition: strict, on the raw state
 * or attribute, and never met by a value that is not a number. The operators of one condition are
 * all required, so `above: 20, below: 80` is a range.
 *
 * The same pass fixed `value: false` / `value: 0`, which were silently ignored (the old code tested
 * the operator for truthiness), so a "not charging" condition could never be written.
 */

const BATTERY = "sensor.roborock_s7_battery";
const VACUUM = "vacuum.roborock_s7";

function hassWith(state: string, attributes: Record<string, unknown> = {}) {
    return withState(fixtureHass(loadSyntheticFixture()), BATTERY, { state, attributes }).hass;
}

function met(condition: ConditionConfig, state: string, attributes: Record<string, unknown> = {}, vars = {}) {
    return isConditionMet(condition, vars, hassWith(state, attributes));
}

describe("numeric conditions (#156)", () => {
    it("compares the state strictly with above and below", () => {
        expect(met({ entity: BATTERY, below: 20 }, "19")).toBe(true);
        expect(met({ entity: BATTERY, below: 20 }, "20")).toBe(false);
        expect(met({ entity: BATTERY, above: 20 }, "21")).toBe(true);
        expect(met({ entity: BATTERY, above: 20 }, "20")).toBe(false);
        expect(met({ entity: BATTERY, below: 20.5 }, "20.4")).toBe(true);
        expect(met({ entity: BATTERY, above: -1 }, "0")).toBe(true);
    });

    it("treats above and below on one condition as a range", () => {
        const range: ConditionConfig = { entity: BATTERY, above: 20, below: 80 };
        expect(met(range, "50")).toBe(true);
        expect(met(range, "10")).toBe(false);
        expect(met(range, "90")).toBe(false);
    });

    it("compares a numeric attribute", () => {
        expect(met({ entity: BATTERY, attribute: "level", below: 20 }, "x", { level: 5 })).toBe(true);
        expect(met({ entity: BATTERY, attribute: "level", below: 20 }, "x", { level: 50 })).toBe(false);
    });

    it("compares an internal variable", () => {
        const hass = fixtureHass(loadSyntheticFixture());
        expect(isConditionMet({ internal_variable: "repeats", above: 1 }, { repeats: 2 }, hass)).toBe(true);
        expect(isConditionMet({ internal_variable: "repeats", above: 1 }, { repeats: 1 }, hass)).toBe(false);
    });

    it.each([
        ["unavailable", "unavailable"],
        ["unknown", "unknown"],
        ["a blank state", ""],
        ["whitespace", "  "],
        ["text", "charging"],
    ])("is never met by %s", (_name, state) => {
        expect(met({ entity: BATTERY, below: 20 }, state)).toBe(false);
        expect(met({ entity: BATTERY, above: -1000 }, state)).toBe(false);
    });

    it.each([
        ["false", false],
        ["true", true],
        ["null", null],
        ["an empty string", ""],
        ["a missing attribute", undefined],
    ])("is never met by an attribute that is %s", (_name, value) => {
        const attributes = value === undefined ? {} : { level: value };
        expect(met({ entity: BATTERY, attribute: "level", below: 20 }, "50", attributes)).toBe(false);
        expect(met({ entity: BATTERY, attribute: "level", above: -20 }, "50", attributes)).toBe(false);
    });

    it("is not met for a removed entity", () => {
        expect(met({ entity: "sensor.removed", below: 20 }, "10")).toBe(false);
    });

    it("requires every operator on the condition", () => {
        expect(met({ entity: BATTERY, value: "10", below: 20 }, "10")).toBe(true);
        expect(met({ entity: BATTERY, value: "10", below: 5 }, "10")).toBe(false);
        expect(met({ entity: BATTERY, value_not: "10", below: 20 }, "10")).toBe(false);
    });
});

describe("value and value_not accept false and 0 (#156)", () => {
    it("matches a boolean attribute that is false", () => {
        expect(met({ entity: BATTERY, attribute: "charging", value: false as never }, "50", { charging: false })).toBe(
            true,
        );
        expect(met({ entity: BATTERY, attribute: "charging", value: false as never }, "50", { charging: true })).toBe(
            false,
        );
    });

    it("matches a state of 0", () => {
        expect(met({ entity: BATTERY, value: 0 as never }, "0")).toBe(true);
        expect(met({ entity: BATTERY, value: 0 as never }, "5")).toBe(false);
        expect(met({ entity: BATTERY, value_not: 0 as never }, "0")).toBe(false);
    });

    it("keeps matching a boolean attribute that is true, as before", () => {
        expect(met({ entity: BATTERY, attribute: "charging", value: true as never }, "50", { charging: true })).toBe(
            true,
        );
    });

    it("does not let a missing source match false or 0", () => {
        const hass = fixtureHass(loadSyntheticFixture());
        expect(isConditionMet({ internal_variable: "missing", value: false as never }, {}, hass)).toBe(false);
        expect(isConditionMet({ internal_variable: "missing", value: 0 as never }, {}, hass)).toBe(false);
        expect(isConditionMet({ value: 0 as never }, {}, hass)).toBe(false);
    });

    it("keeps the existing value and value_not behaviour", () => {
        const hass = fixtureHass(loadSyntheticFixture());
        const state = hass.states[VACUUM].state;
        expect(isConditionMet({ entity: VACUUM, value: state }, {}, hass)).toBe(true);
        expect(isConditionMet({ entity: VACUUM, value_not: state }, {}, hass)).toBe(false);
        expect(isConditionMet({ entity: VACUUM, value_not: "something else" }, {}, hass)).toBe(true);
        expect(isConditionMet({ entity: "select.removed", value_not: "on" }, {}, hass)).toBe(true);
        // A condition without an operator is not met, as before.
        expect(isConditionMet({ entity: VACUUM }, {}, hass)).toBe(false);
    });
});
