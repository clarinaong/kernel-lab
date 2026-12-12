import type {
  CpuEvent,
  CpuInspection,
  CpuState,
} from '../types/generated/inputs';

import type { CompletedRun } from './store';
import { TIMELINE_RENDER_LIMIT } from './timeline-data';

// Navigation and inspection share the same completeness and display limits.
export function inspectionAvailability(run?: CompletedRun) {
  if (!run) return 'unavailable';
  const trace = run.result.trace;
  if (
    !trace?.inspection ||
    trace.inspection.changes.length !== trace.events.length
  )
    return 'unavailable';
  if (
    trace.events.length > TIMELINE_RENDER_LIMIT ||
    trace.intervals.length > TIMELINE_RENDER_LIMIT ||
    run.configuration.processes.length > TIMELINE_RENDER_LIMIT ||
    trace.inspection.initial.readyQueues.length > TIMELINE_RENDER_LIMIT
  )
    return 'limited';
  return 'ready';
}

const labels: Record<CpuEvent['type'], string> = {
  arrival: 'Arrival',
  dispatch: 'Dispatch',
  completion: 'Completion',
  preemption: 'Preemption',
  quantumExpiration: 'Quantum expiration',
  queueDispatch: 'Queue dispatch',
  queueLevelChange: 'Queue level change',
  priorityPreemption: 'Priority preemption',
  priorityBoost: 'Priority boost',
  contextSwitchStart: 'Context switch start',
  contextSwitchEnd: 'Context switch end',
};
export function eventLabel(event: CpuEvent): string {
  return `${labels[event.type]}${'processId' in event ? ` · ${event.processId}` : ''}`;
}

// Apply only explicit Rust replacements and queue splices. No scheduling,
// elapsed-time arithmetic, sorting, or workload-derived state is performed here.
export function inspectionState(
  history: CpuInspection,
  boundary: number,
): CpuState {
  let cpu = history.initial.cpu;
  const processes = [...history.initial.processes];
  const readyQueues = history.initial.readyQueues.map((queue) => [...queue]);
  for (let index = 0; index < boundary; index++) {
    const change = history.changes[index];
    cpu = change.cpu;
    for (const process of change.processes)
      processes[process.processIndex] = process;
    for (const queue of change.readyQueueChanges) {
      readyQueues[queue.queueLevel].splice(
        queue.start,
        queue.deleteCount,
        ...queue.insert,
      );
    }
  }
  return { cpu, processes, readyQueues };
}
