import type { CpuWorkload } from '../types/generated/inputs';
import type { CpuDraft } from './draft';

export type CpuExampleId =
  | 'fcfs-convoy'
  | 'srtf-preemption'
  | 'round-robin-switching'
  | 'mlfq-interruption'
  | 'mlfq-boosts';

export const cpuExamples: {
  id: CpuExampleId;
  label: string;
  description: string;
}[] = [
  {
    id: 'fcfs-convoy',
    label: 'FCFS convoy effect',
    description:
      'Short jobs wait behind a long job that arrives at the same time. Try SJF with these same processes to compare their waiting times; run each configuration yourself.',
  },
  {
    id: 'srtf-preemption',
    label: 'SRTF preemption',
    description:
      'Arriving jobs with shorter remaining work preempt the running job. Compare first-response time (until first execution) with total waiting time, which also includes waits after preemption.',
  },
  {
    id: 'round-robin-switching',
    label: 'Round Robin and switching',
    description:
      'Round Robin rotates CPU access while context switches consume time. Change the quantum and overhead to observe the tradeoff between response and switching cost; no setting is always best.',
  },
  {
    id: 'mlfq-interruption',
    label: 'MLFQ demotion and interruption',
    description:
      'P1 exhausts its first queue budget and is demoted. P2 arrives in a higher-priority queue and interrupts P1, which retains its unused budget when it resumes. Periodic boosts are disabled.',
  },
  {
    id: 'mlfq-boosts',
    label: 'MLFQ priority boosts',
    description:
      'Periodic boosts move unfinished processes to the highest-priority queue and reset their budgets every 6 ticks. Inspect the recorded boost order: queue order is deterministic, including simultaneous events.',
  },
];

// Curated engine inputs contain no descriptive metadata or expected output.
export const cpuExampleConfigurations: Record<CpuExampleId, CpuWorkload> = {
  'fcfs-convoy': {
    processes: [
      { id: 'P1', arrivalTime: 0, cpuBurst: 12 },
      { id: 'P2', arrivalTime: 0, cpuBurst: 1 },
      { id: 'P3', arrivalTime: 0, cpuBurst: 1 },
    ],
    algorithm: { type: 'fcfs' },
    contextSwitchOverhead: 0,
  },
  'srtf-preemption': {
    processes: [
      { id: 'P1', arrivalTime: 0, cpuBurst: 8 },
      { id: 'P2', arrivalTime: 1, cpuBurst: 4 },
      { id: 'P3', arrivalTime: 2, cpuBurst: 2 },
    ],
    algorithm: { type: 'srtf' },
    contextSwitchOverhead: 0,
  },
  'round-robin-switching': {
    processes: [
      { id: 'P1', arrivalTime: 0, cpuBurst: 5 },
      { id: 'P2', arrivalTime: 1, cpuBurst: 3 },
      { id: 'P3', arrivalTime: 2, cpuBurst: 1 },
    ],
    algorithm: { type: 'roundRobin', timeQuantum: 2 },
    contextSwitchOverhead: 1,
  },
  'mlfq-interruption': {
    processes: [
      { id: 'P1', arrivalTime: 0, cpuBurst: 7 },
      { id: 'P2', arrivalTime: 3, cpuBurst: 1 },
    ],
    algorithm: {
      type: 'mlfq',
      timeQuantums: [2, 4],
      priorityBoostInterval: null,
    },
    contextSwitchOverhead: 0,
  },
  'mlfq-boosts': {
    processes: [
      { id: 'P1', arrivalTime: 0, cpuBurst: 8 },
      { id: 'P2', arrivalTime: 0, cpuBurst: 8 },
    ],
    algorithm: { type: 'mlfq', timeQuantums: [2, 4], priorityBoostInterval: 6 },
    contextSwitchOverhead: 0,
  },
};

export function cpuExampleDraft(id: CpuExampleId): CpuDraft {
  const { processes, algorithm, contextSwitchOverhead } =
    cpuExampleConfigurations[id];
  return {
    processes: processes.map((process) => ({
      key: crypto.randomUUID(),
      id: process.id,
      arrivalTime: String(process.arrivalTime),
      cpuBurst: String(process.cpuBurst),
    })),
    policy: algorithm.type,
    overhead: String(contextSwitchOverhead),
    quantum:
      algorithm.type === 'roundRobin' ? String(algorithm.timeQuantum) : '2',
    quantums:
      algorithm.type === 'mlfq' ? algorithm.timeQuantums.join(', ') : '2, 4, 8',
    boost:
      algorithm.type === 'mlfq' && algorithm.priorityBoostInterval != null
        ? String(algorithm.priorityBoostInterval)
        : '',
  };
}
