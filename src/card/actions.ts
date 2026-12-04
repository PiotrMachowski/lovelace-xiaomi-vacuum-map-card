import { ActionHandlerEvent, handleAction, HomeAssistant } from "custom-card-helpers";

import type { ActionableObjectConfig, ActionHandlerFunction, ReplacedKey, VariablesStorage } from "../types/types";
import { ServiceCallSchema } from "../model/map_mode/service-call-schema";
import { TemplatableItemValue } from "../model/map_mode/templatable-value";
import { getFilledTemplate } from "../utils";
import type { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import { activateFeedbackAt, FailureReport, feedbackKey, FeedbackPlace } from "./action-feedback";
import { callServiceReported } from "./run";

/**
 * Icon and tile actions (`tap_action`, `hold_action`, `double_tap_action`). Placeholders are filled
 * from the current selection and variables, then `custom-card-helpers` performs the action with
 * every service call routed through `callServiceReported`, so a rejection is shown on the icon or
 * tile that was tapped.
 */
export function createActionWithConfigHandler(
    node: XiaomiVacuumMapCard,
    config: ActionableObjectConfig | undefined,
    action?: string,
): ActionHandlerFunction {
    if (action) {
        return (): void => handleActionWithConfig(node, config, action);
    }
    return (ev?: ActionHandlerEvent): void => handleActionWithConfig(node, config, ev?.detail?.action ?? "tap");
}

/**
 * How a failure of an icon's or tile's action is reported: on that control, named by its tooltip
 * or label ("Couldn't run Start"), or "Couldn't run that" when it has neither.
 */
function actionFailureReport(node: XiaomiVacuumMapCard, config: ActionableObjectConfig): FailureReport {
    const c = config as { tooltip?: unknown; label?: unknown };
    const name = [c.tooltip, c.label].find(value => typeof value === "string" && value.trim() !== "") as
        | string
        | undefined;
    const place: FeedbackPlace = { kind: "control", key: feedbackKey(config) };
    return {
        place,
        title: name
            ? node._localize(["feedback.action_failed", "{0}", name] as [string, string, string])
            : node._localize("feedback.action_failed_unnamed"),
    };
}

export function handleActionWithConfig(
    node: XiaomiVacuumMapCard,
    config: ActionableObjectConfig | undefined,
    action: string,
): void {
    if (node.hass && config && action) {
        const report = actionFailureReport(node, config);
        // A tap, hold or double tap on an icon or tile that says why its action failed opens the
        // reason, or dismisses it: it never repeats the call that just failed.
        if (activateFeedbackAt(node, report.place)) return;
        const currentPreset = node._getCurrentPreset();
        const currentMode = node._getCurrentMode();
        let itemVariables: VariablesStorage = {};
        itemVariables[TemplatableItemValue.VACUUM_ENTITY_ID] = currentPreset.entity;
        if (Object.prototype.hasOwnProperty.call(config, "attribute")) {
            itemVariables[TemplatableItemValue.ATTRIBUTE] = (config as { attribute: ReplacedKey }).attribute;
        }
        if (Object.prototype.hasOwnProperty.call(config, "variables")) {
            itemVariables = { ...itemVariables, ...config["variables"] };
        }
        const entity_id = Object.prototype.hasOwnProperty.call(config, "entity")
            ? (config as { entity: string }).entity
            : currentPreset.entity;
        const { selection, variables } = node._getSelection(currentMode);
        const defaultVariables = ServiceCallSchema.getDefaultVariables(
            entity_id,
            selection,
            node.repeats,
            currentMode?.isPointSelection(),
        );
        const filled = getFilledTemplate(
            config as Record<string, unknown>,
            defaultVariables,
            itemVariables,
            node.internalVariables,
            currentMode?.variables ?? {},
            variables,
        );
        // `handleAction` sends `call-service` and `toggle` without waiting for the answer, so a
        // rejected call vanished. Every call it makes goes through the card instead, which reports
        // a rejection to the user.
        const reportingHass = {
            ...node.hass,
            callService: (
                domain: string,
                service: string,
                data?: Record<string, unknown>,
                target?: Record<string, unknown>,
            ) => callServiceReported(node, report, domain, service, data, target),
        };
        handleAction(
            node,
            reportingHass as unknown as HomeAssistant,
            withCallServiceActions(filled as ActionableObjectConfig),
            action,
        );
    }
}

const ACTION_KEYS = ["tap_action", "hold_action", "double_tap_action"] as const;

/**
 * Home Assistant 2024.8 renamed `call-service` to `perform-action` (with `perform_action` and
 * `data`), and the frontend writes the new form. `custom-card-helpers` only knows `call-service`
 * and silently ignores `perform-action`, and since 2.0 it sends only `data`, dropping the legacy
 * `service_data` that existing configurations and platform templates still use. Both forms are
 * passed to it as `call-service` with `data`.
 */
export function withCallServiceActions(config: ActionableObjectConfig): ActionableObjectConfig {
    const result = { ...config } as Record<string, unknown>;
    for (const key of ACTION_KEYS) {
        const action = result[key] as Record<string, unknown> | undefined;
        if (!action || (action.action !== "perform-action" && action.action !== "call-service")) continue;
        const { perform_action, data, service_data, ...rest } = action;
        result[key] = {
            ...rest,
            action: "call-service",
            service: rest.service ?? perform_action,
            data: service_data ?? data,
        };
    }
    return result;
}
