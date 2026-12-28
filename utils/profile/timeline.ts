/** Whether a contribution log appears, and is counted, on a profile's timeline. */
export function isTimelineContribution(log: { action_type: string }): boolean {
    return log.action_type !== "SUGGEST"
}
