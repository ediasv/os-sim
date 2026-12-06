/**
 * Lane geometry shared by the on-screen Gantt and the exported SVG (#38, #39),
 * in pixels at 100% zoom. The values are those of the Figma components:
 * a 73 px tick, 44 px lanes holding a 28 px bar (DEC-08, FE-DEC-12).
 */

/** Width of one tick cell at 100%. */
export const TICK = 73;
/** Label column of a lane (task or CPU name). */
export const LABEL_WIDTH = 90;
export const LANE_HEIGHT = 44;
/** Top of the bar inside a lane. */
export const BAR_TOP = 8;
export const BAR_HEIGHT = 28;
/** Side of the 12 x 12 box every marker shape is drawn in. */
export const MARKER = 12;
/** Vertical step between markers that share a lane and an instant (FE-17). */
export const MARKER_STEP = 13;
/** Distance from the lane top to the top of the first marker. */
export const MARKER_OFFSET = 34;
/** Height of the strip that marks a forced segment along the bar's foot. */
export const FORCED_STRIP = 4;

/** A lane grows to hold its deepest marker stack instead of overlapping. */
export const laneHeight = (depth: number): number =>
    LANE_HEIGHT + (depth - 1) * MARKER_STEP;

/** Estimated advance of Inter text; viewers without the font differ a little. */
export const textWidth = (text: string, size: number): number =>
    text.length * size * 0.55;

/** Room for a lane label: the label column minus the color chip and its gap. */
export const LANE_LABEL_WIDTH = LABEL_WIDTH - 18 - 6;
export const LANE_LABEL_SIZE = 12;

export interface LaneLabel {
    /** Text drawn in the label column. */
    readonly text: string;
    /** Whole label, for the tooltip, when `text` is not the plain one. */
    readonly full: string | null;
}

/**
 * Lane label of a task, shared by the screen and the SVG (DEC-48). The plain
 * "Tarefa <id>" is kept when it fits; otherwise the prefix is dropped so the
 * ID (the name the professor reads, e.g. `Ps02`, `esp02`) appears whole, and
 * only an ID that still does not fit is cut with an ellipsis. `full` is set
 * whenever the text differs from "Tarefa <id>".
 */
export function laneLabel(id: string): LaneLabel {
    const full = `Tarefa ${id}`;
    if (textWidth(full, LANE_LABEL_SIZE) <= LANE_LABEL_WIDTH) {
        return { text: full, full: null };
    }
    if (textWidth(id, LANE_LABEL_SIZE) <= LANE_LABEL_WIDTH) {
        return { text: id, full };
    }
    const room = Math.floor(LANE_LABEL_WIDTH / (LANE_LABEL_SIZE * 0.55));
    return {
        text: `${Array.from(id)
            .slice(0, room - 1)
            .join('')}…`,
        full,
    };
}
