/* eslint-disable @typescript-eslint/no-explicit-any */
import { ActionHandlerEvent, forwardHaptic } from "custom-card-helpers";
import { ActionHandlerFunction, VariablesStorage } from "../types/types";
import type { MapMode } from "../model/map_mode/map-mode";
import { EVENT_SERVICE_CALL } from "../const";
import { prepareActiveRoomRun, startActiveRoomRun } from "./active-run";
import type { ServiceCall } from "../model/map_mode/service-call";
import { SelectionType } from "../model/map_mode/selection-type";
import type { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import { errorMessage } from "../utils";
import {
    dismissFeedbackAt,
    FailureReport,
    FeedbackPlace,
    MAP_PLACE,
    reportFailure,
    reportFeedback,
    RUN_PLACE,
    activateFeedbackAt,
    ACTION_REFUSAL_MS,
    showActionFeedback,
} from "./action-feedback";
import { getUsableSelectedRooms } from "./selection";
import { ACTIVITY_SUCCESS_MS, ActivityHandle, beginActivity } from "./control-activity";
import { getUnsendableRoomIds } from "./rooms";
import { selectionChanged } from "./selection";
import { setCurrentMode } from "./selection";

/** How long the run button keeps its icon-only success (a check), in ms: every control's. */
export const RUN_FEEDBACK_MS = ACTIVITY_SUCCESS_MS;

/**
 * Where a run's result is shown: on the run button, or, in a `run_immediately` mode (which has no
 * run button: the tap on the map runs), in the map's pill.
 */
function runPlace(card: XiaomiVacuumMapCard): FeedbackPlace {
    return card._getCurrentMode()?.runImmediately ? MAP_PLACE : RUN_PLACE;
}

/** Why a run was refused, as the run button or the map's pill says it. */
type Refusal = "no_selection" | "vacuum_unavailable" | "rooms_unavailable";

const REFUSALS: Record<Refusal, { tone: "neutral" | "failure"; icon: string; title: string }> = {
    // Guidance, not an error: the run button's own surface and an information icon.
    no_selection: { tone: "neutral", icon: "mdi:information-outline", title: "feedback.select_first" },
    vacuum_unavailable: { tone: "failure", icon: "mdi:close", title: "feedback.vacuum_unavailable" },
    rooms_unavailable: { tone: "failure", icon: "mdi:close", title: "feedback.rooms_unavailable" },
};

function refuse(card: XiaomiVacuumMapCard, refusal: Refusal): void {
    const { tone, icon, title } = REFUSALS[refusal];
    reportFeedback(card, runPlace(card), { tone, icon, title: card._localize(title), duration: ACTION_REFUSAL_MS });
}

/** A run's failure (Home Assistant rejected it, or its template could not be rendered). */
function sendFailure(card: XiaomiVacuumMapCard): FailureReport {
    return { place: runPlace(card), title: card._localize("feedback.send_failed") };
}

/**
 * Refuses a run while the preset's vacuum is missing or `unavailable` (offline, a dead battery after
 * a failed dock). Home Assistant skips an unavailable entity without an error, so the call would
 * "succeed", the card would report success, clear the selection and show a run that never started.
 * `unknown` is not refused: the entity is available and Home Assistant still delivers the call.
 * Returns true when the run was refused.
 */
function refuseUnavailableVacuum(card: XiaomiVacuumMapCard): boolean {
    const entity = card._getCurrentPreset().entity;
    const state = card.hass?.states?.[entity];
    if (state && state.state !== "unavailable") return false;
    refuse(card, "vacuum_unavailable");
    return true;
}

/**
 * Whether a ROOM run's selected rooms would reach the service call as an empty room list. The
 * card's warning names the ids; the refusal is the feedback at the moment of the tap, so the run
 * never appears to have been sent.
 */
function hasUnsendableRoomSelection(card: XiaomiVacuumMapCard, mode: MapMode | undefined): boolean {
    return getUnsendableRoomIds(card, mode).length > 0;
}

/**
 * The visual editor's "copy service call" (only the editor's preview card listens for it): the
 * call, or why there is none, goes back to the editor in `EVENT_SERVICE_CALL` (`serviceCall` or
 * `error`), and the editor says it next to its button. The card itself shows nothing.
 */
export async function handleServiceCallGet(card: XiaomiVacuumMapCard): Promise<void> {
    const currentPreset = card._getCurrentPreset();
    const currentMode = card._getCurrentMode();
    const answer = (detail: { serviceCall?: string; error?: string }): void => {
        window.dispatchEvent(Object.assign(new Event(EVENT_SERVICE_CALL), detail));
    };
    if (hasUnsendableRoomSelection(card, currentMode)) {
        answer({ error: card._localize("feedback.rooms_unavailable") });
        return;
    }
    const { selection, variables } = card._getSelection(currentMode);
    if ((selection as any[]).length === 0 || !currentMode) {
        answer({ error: card._localize("feedback.select_first") });
        return;
    }
    let serviceCalls: ServiceCall[];
    try {
        serviceCalls = await currentMode.getServiceCalls(card.hass, currentPreset.entity, selection, card.repeats, {
            ...card.internalVariables,
            ...variables,
        });
    } catch (e) {
        answer({ error: `${card._localize("feedback.send_failed")}: ${errorMessage(e)}` });
        return;
    }
    answer({ serviceCall: JSON.stringify(serviceCalls.length === 1 ? serviceCalls[0] : serviceCalls, null, 2) });
}

export async function runSelection(card: XiaomiVacuumMapCard, debug: boolean): Promise<void> {
    const currentPreset = card._getCurrentPreset();
    const currentMode = card._getCurrentMode();
    // One run at a time, from the first tap until Home Assistant answered: a templated mode
    // renders through the websocket first, so a guard placed after the render would let a quick
    // second tap render and send the same run again once the first call finished. The spinning
    // run button already says a run is out, so the second tap is ignored without a word.
    if (!debug && !(card.config.debug ?? false) && card.serviceCallInFlight) return;
    // A ROOM mode whose whole selection is unavailable sends nothing: refuse before the template
    // render or the service call, and keep the selection so the user can see what happened.
    if (hasUnsendableRoomSelection(card, currentMode)) {
        refuse(card, "rooms_unavailable");
        return;
    }
    const { selection, variables } = card._getSelection(currentMode);
    const nothingSelected = (selection as any[]).length === 0 || !currentMode;
    if (nothingSelected) {
        // Said after the reset below, which gives a zone mode its default zone back: the hint is
        // about the selection the user now sees.
    } else {
        const showOnly = debug || (card.config.debug ?? false);
        // Showing the call (hold, `debug`) sends nothing, so it works while the vacuum is offline.
        if (!showOnly && refuseUnavailableVacuum(card)) return;
        const place = runPlace(card);
        // A run_immediately tap has no run button: the map's pill says "Sending…" past the busy
        // delay and "Sent" once accepted, the run button's words (`control-activity.ts`).
        let activity: ActivityHandle | undefined;
        if (!showOnly) {
            card.serviceCallInFlight = true;
            // The spinner replaces an older message on the run button.
            dismissFeedbackAt(card, place);
            if (place.kind === "map") activity = beginActivity(card, place, { variant: "run" });
        }
        let sent = false;
        try {
            sent = await sendSelection(card, currentMode, selection, variables, showOnly);
        } finally {
            if (!showOnly) card.serviceCallInFlight = false;
        }
        if (!sent) {
            activity?.failed();
            return;
        }
        // Accepted: an icon-only check on the run button for a moment. It replaces an older refusal.
        if (activity) {
            activity.accepted();
        } else if (!showOnly) {
            showActionFeedback(card, place, {
                tone: "success",
                icon: "mdi:check",
                title: "",
                duration: RUN_FEEDBACK_MS,
            });
        }
    }
    if (currentPreset.clean_selection_on_start ?? true) {
        setCurrentMode(card, card.selectedMode);
    }
    selectionChanged(card);
    if (nothingSelected) refuse(card, "no_selection");
}

/**
 * Builds (and renders) the service call and sends it, or only shows it when `showOnly`. Resolves to
 * whether the run went through; on a failure the run button (or the map's pill) says why and the
 * selection stays for another attempt.
 */
async function sendSelection(
    card: XiaomiVacuumMapCard,
    currentMode: MapMode,
    selection: unknown[],
    variables: VariablesStorage,
    showOnly: boolean,
): Promise<boolean> {
    const entity = card._getCurrentPreset().entity;
    // `runSelection` refuses a ROOM selection that would send nothing before it gets here, and an
    // empty `selection` takes the `no_selection` path, so a ROOM run always carries a room id.
    const runRoomIds =
        currentMode.selectionType === SelectionType.ROOM
            ? getUsableSelectedRooms(card, currentMode).map(room => String(room.toVacuum()))
            : [];
    // A zone run is shown on the map in place of the selection it clears, so the map shows the sent
    // zones, not a new editable one; taken before the template render awaits, as the room ids are.
    // A selection that stays (`clean_selection_on_start: false`) is the run's area already.
    const runZones =
        currentMode.isManualRectangleSelection() && (card._getCurrentPreset().clean_selection_on_start ?? true)
            ? card.selectedManualRectangles.map(r => ({ zone: r.vacuumZone, angle: r.angle }))
            : [];
    let serviceCalls: ServiceCall[];
    try {
        serviceCalls = await currentMode.getServiceCalls(card.hass, entity, selection, card.repeats, {
            ...card.internalVariables,
            ...variables,
        });
    } catch (e) {
        reportFailure(card, sendFailure(card), errorMessage(e));
        return false;
    }
    if (showOnly) {
        const message = JSON.stringify(serviceCalls.length === 1 ? serviceCalls[0] : serviceCalls, null, 2);
        console.log(message);
        window.alert(message);
        forwardHaptic("success");
        return true;
    }
    // The run's baseline is the state shown when the call goes out, not when it is answered.
    const run =
        runRoomIds.length > 0
            ? prepareActiveRoomRun(card, entity, runRoomIds, currentMode)
            : runZones.length > 0
              ? prepareActiveRoomRun(card, entity, [], currentMode, runZones)
              : undefined;
    // A sequence goes out one call at a time, each after Home Assistant accepted the one before; a
    // failed step stops the rest, so a vacuum never gets a start without the zone it was given.
    for (const serviceCall of serviceCalls) {
        const accepted = await callServiceReported(
            card,
            sendFailure(card),
            serviceCall.domain,
            serviceCall.service,
            serviceCall.serviceData,
            serviceCall.target,
        );
        if (!accepted) return false;
    }
    // Accepted: the run button shows it (a check), right where the user tapped.
    forwardHaptic("success");
    if (run) startActiveRoomRun(card, run);
    return true;
}

/**
 * Calls a Home Assistant service and resolves to whether it was accepted. A rejection, or a
 * `callService` that throws before returning a promise, is shown on the card where `report` says
 * (the control that started it), and never rejects, so no caller can drop the error on the floor.
 * Every service call the card makes goes through it or through `callServiceForReason`. Home
 * Assistant's own failure notification is turned off (`notifyOnError`), so a failure is reported
 * once, with Home Assistant's translated message when the error carries one. An accepted call takes
 * away an older failure of the same control.
 */
export async function callServiceReported(
    card: XiaomiVacuumMapCard,
    report: FailureReport,
    domain: string,
    service: string,
    serviceData?: Record<string, unknown>,
    target?: Record<string, unknown>,
): Promise<boolean> {
    const failure = await callServiceForReason(card, domain, service, serviceData, target);
    if (failure === undefined) {
        dismissFeedbackAt(card, report.place);
        return true;
    }
    reportFailure(card, report, failure);
    return false;
}

/**
 * Calls a Home Assistant service for a control that reports its own outcome on itself. Resolves to
 * undefined when the call was accepted, or to the reason it failed (Home Assistant's translated
 * message when the error carries one); never rejects, and shows nothing.
 */
export async function callServiceForReason(
    card: XiaomiVacuumMapCard,
    domain: string,
    service: string,
    serviceData?: Record<string, unknown>,
    target?: Record<string, unknown>,
): Promise<string | undefined> {
    try {
        await (card.hass.callService as CallServiceWithNotify)(domain, service, serviceData, target, false);
        return undefined;
    } catch (e) {
        console.error(`Service call ${domain}.${service} failed`, serviceData, e);
        return await serviceErrorMessage(card, e);
    }
}

/** `hass.callService` with the frontend's `notifyOnError` argument (Home Assistant 2023.x+). */
type CallServiceWithNotify = (
    domain: string,
    service: string,
    serviceData?: Record<string, unknown>,
    target?: Record<string, unknown>,
    notifyOnError?: boolean,
) => Promise<unknown>;

interface TranslatedServiceError {
    translation_domain?: string;
    translation_key?: string;
    translation_placeholders?: Record<string, string>;
}

/** The message Home Assistant's own notification would show: the translated exception, if any. */
async function serviceErrorMessage(card: XiaomiVacuumMapCard, e: unknown): Promise<string> {
    const error = (e ?? {}) as TranslatedServiceError;
    const load = (
        card.hass as unknown as {
            loadBackendTranslation?: (
                category: string,
                integration?: string,
            ) => Promise<(key: string, placeholders?: Record<string, string>) => string>;
        }
    ).loadBackendTranslation;
    if (error.translation_domain && error.translation_key && typeof load === "function") {
        try {
            const localize = await load.call(card.hass, "exceptions", error.translation_domain);
            const translated = localize(
                `component.${error.translation_domain}.exceptions.${error.translation_key}.message`,
                error.translation_placeholders,
            );
            if (translated) return translated;
        } catch {
            // Fall back to the raw message below.
        }
    }
    return errorMessage(e);
}

export function handleRunAction(card: XiaomiVacuumMapCard): ActionHandlerFunction {
    // `runSelection` reports its own failures, so the action handler drops the promise.
    return (ev?: ActionHandlerEvent): void => void runAction(card, ev);
}

async function runAction(card: XiaomiVacuumMapCard, ev?: ActionHandlerEvent): Promise<void> {
    if (card.hass && ev?.detail?.action) {
        // A tap on a run button that says why a run failed opens the reason, or dismisses it; it
        // never runs again by itself.
        if (activateFeedbackAt(card, RUN_PLACE)) return;
        switch (ev.detail.action) {
            case "tap":
                await runSelection(card, false);
                break;
            case "hold":
                await runSelection(card, true);
                break;
            case "double_tap":
                console.log(
                    JSON.stringify(
                        {
                            ...card._getCurrentPreset(),
                            additional_presets: undefined,
                            title: undefined,
                            type: undefined,
                        },
                        null,
                        2,
                    ),
                );
                window.alert("Configuration available in browser's console");
                forwardHaptic("success");
                break;
        }
    }
}
