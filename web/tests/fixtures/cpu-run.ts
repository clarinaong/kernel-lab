import type {
  CpuInspection,
  CpuProcessState,
} from '../../src/types/generated/inputs';
import type { CompletedRun } from '../../src/cpu/store';
export const processState = (
  processIndex: number,
  state: CpuProcessState['state'],
  remainingTime: number,
): CpuProcessState => ({
  processIndex,
  state,
  remainingTime,
  queueLevel: null,
  remainingBudget: null,
});
export function sample(): CompletedRun {
  const history: CpuInspection = {
    initial: {
      cpu: { type: 'idle' },
      readyQueues: [[]],
      processes: [
        processState(0, 'notArrived', 5),
        processState(1, 'notArrived', 2),
        processState(2, 'notArrived', 1),
      ],
    },
    changes: [
      {
        cpu: { type: 'idle' },
        processes: [processState(0, 'ready', 5)],
        readyQueueChanges: [
          { queueLevel: 0, start: 0, deleteCount: 0, insert: [0] },
        ],
      },
      {
        cpu: { type: 'running', processIndex: 0 },
        processes: [processState(0, 'running', 5)],
        readyQueueChanges: [
          { queueLevel: 0, start: 0, deleteCount: 1, insert: [] },
        ],
      },
      {
        cpu: { type: 'running', processIndex: 0 },
        processes: [processState(0, 'running', 4), processState(1, 'ready', 2)],
        readyQueueChanges: [
          { queueLevel: 0, start: 0, deleteCount: 0, insert: [1] },
        ],
      },
      {
        cpu: { type: 'running', processIndex: 0 },
        processes: [processState(0, 'running', 3), processState(2, 'ready', 1)],
        readyQueueChanges: [
          { queueLevel: 0, start: 1, deleteCount: 0, insert: [2] },
        ],
      },
      {
        cpu: { type: 'idle' },
        processes: [processState(0, 'completed', 0)],
        readyQueueChanges: [],
      },
    ],
  };
  return {
    configuration: {
      algorithm: { type: 'fcfs' },
      contextSwitchOverhead: 0,
      processes: [
        { id: 'P1', arrivalTime: 0, cpuBurst: 5 },
        { id: 'P2', arrivalTime: 1, cpuBurst: 2 },
        { id: 'P3', arrivalTime: 2, cpuBurst: 1 },
      ],
    },
    result: {
      trace: {
        events: [
          { type: 'arrival', processId: 'P1', time: 0 },
          { type: 'dispatch', processId: 'P1', time: 0 },
          { type: 'arrival', processId: 'P2', time: 1 },
          { type: 'arrival', processId: 'P3', time: 2 },
          { type: 'completion', processId: 'P1', time: 5 },
        ],
        intervals: [],
        inspection: history,
      },
      finalTime: 8,
      metrics: [],
      aggregates: {
        completedProcesses: 3,
        totalDuration: 8,
        busyTime: 8,
        idleTime: 0,
        contextSwitchTime: 0,
        contextSwitchCount: 2,
        cpuUtilization: 1,
        throughput: 0.375,
        waiting: { mean: 3, p50: 4, p95: 5 },
        turnaround: { mean: 17 / 3, p50: 6, p95: 6 },
        response: { mean: 3, p50: 4, p95: 5 },
      },
    },
  };
}
