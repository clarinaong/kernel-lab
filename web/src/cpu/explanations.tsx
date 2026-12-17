import { Disclosure } from '../components/disclosure';
import { formatMetric } from '../components/metric-format';
import type {
  CpuEvent,
  CpuState,
  SchedulingAlgorithm,
} from '../types/generated/inputs';
import {
  eventLabel,
  inspectionAvailability,
  inspectionState,
} from './inspection-state';
import type { CompletedRun } from './store';

const ticks = (value: number) =>
  `${formatMetric(value, { format: 'count' })} ${value === 1 ? 'tick' : 'ticks'}`;
const count = (value: number) => formatMetric(value, { format: 'count' });

function algorithmOverview(algorithm: SchedulingAlgorithm): string {
  switch (algorithm.type) {
    case 'fcfs':
      return 'FCFS runs ready processes in arrival order, breaking simultaneous arrival ties by input order. A running process finishes its CPU burst without preemption.';
    case 'sjf':
      return 'SJF selects the shortest CPU burst among processes that have arrived. It runs that process to completion without preemption.';
    case 'srtf':
      return 'SRTF selects the shortest remaining CPU work among arrived processes. A ready process preempts the running process only when its remaining work is strictly shorter. Equal remaining work does not cause preemption.';
    case 'roundRobin':
      return `Round Robin rotates the ready queue in FIFO order with a quantum of ${ticks(algorithm.timeQuantum)}. An unfinished process returns to the queue after its quantum expires.`;
    case 'mlfq':
      return `MLFQ selects the highest-priority ready queue; queue 0 has the highest priority. Queue budgets are ${algorithm.timeQuantums.map((budget, level) => `${count(level)}: ${ticks(budget)}`).join('; ')}. Exhausting a budget demotes an unfinished process until the lowest queue, where its budget is renewed. Higher-priority arrivals can interrupt lower-priority execution.${algorithm.priorityBoostInterval == null ? ' Periodic boosts are disabled.' : ` Every ${ticks(algorithm.priorityBoostInterval)}, a boost moves arrived, unfinished processes to queue 0 and resets their budgets.`}`;
  }
}

// Describe recorded actions and projected state only. Prefix inspection identifies
// resumption and a recorded boost; it never ranks jobs or predicts a later event.
function eventExplanation(
  event: CpuEvent,
  previous: readonly CpuEvent[],
  state: CpuState,
  run: CompletedRun,
): string {
  const algorithm = run.configuration.algorithm;
  const process =
    'processId' in event
      ? state.processes[
          run.configuration.processes.findIndex(
            (process) => process.id === event.processId,
          )
        ]
      : undefined;
  switch (event.type) {
    case 'arrival':
      return `${event.processId} arrives and joins ${process?.queueLevel == null ? 'the ready queue' : `ready queue ${count(process.queueLevel)}`}.${process ? ` It has ${ticks(process.remainingTime)} of CPU work remaining.` : ''}`;
    case 'dispatch': {
      const resumed = previous.some(
        (previous) =>
          previous.type === 'dispatch' &&
          previous.processId === event.processId,
      );
      return `${event.processId} ${resumed ? 'resumes CPU execution' : 'starts CPU execution for the first time'}.${process ? ` It has ${ticks(process.remainingTime)} remaining.` : ''} The engine selected this process under the configured policy.`;
    }
    case 'completion':
      return `${event.processId} completes its CPU burst. It has no CPU work remaining. This event does not apply the next dispatch.`;
    case 'preemption':
      return `${event.processId} is preempted with ${ticks(event.remainingTime)} remaining and returns to the ready queue. SRTF preempts only for strictly shorter ready work; ties do not cause this event.`;
    case 'quantumExpiration':
      return algorithm.type === 'mlfq'
        ? `${event.processId} exhausts its MLFQ budget with ${ticks(event.remainingTime)} remaining and returns to ready state.${process?.queueLevel != null && process.remainingBudget != null ? ` Its recorded queue is ${count(process.queueLevel)} and its budget is ${ticks(process.remainingBudget)} at this event.` : ''} Any queue-level change is shown by its own event.`
        : `${event.processId} exhausts its quantum${algorithm.type === 'roundRobin' ? ` of ${ticks(algorithm.timeQuantum)}` : ''} with ${ticks(event.remainingTime)} remaining and returns to the ready queue. Same-time arrivals are processed before this expiration and requeueing.`;
    case 'queueDispatch':
      return `${event.processId} is executing from MLFQ queue ${count(event.queueLevel)} with ${ticks(event.remainingBudget)} of budget. This event records queue details for the preceding dispatch.`;
    case 'queueLevelChange':
      return `${event.processId} is demoted from queue ${count(event.fromQueue)} to queue ${count(event.toQueue)}. Its new budget is ${ticks(event.remainingBudget)}. Lower-numbered queues have higher priority.`;
    case 'priorityPreemption': {
      const boosted =
        previous.at(-1)?.type === 'priorityBoost' &&
        previous.at(-1)?.time === event.time;
      return `${boosted ? `After the recorded boost, ${event.processId} is rescheduled` : `Higher-priority ready work preempts ${event.processId}`}. It has ${ticks(event.remainingTime)} remaining in queue ${count(event.queueLevel)} with ${ticks(event.remainingBudget)} of ${boosted ? 'reset' : 'preserved'} budget.`;
    }
    case 'priorityBoost':
      return `The periodic MLFQ boost moves the recorded processes to queue 0 in this order: ${event.queueOrder.length ? event.queueOrder.join(', ') : 'none'}. Each receives ${ticks(event.remainingBudget)} of budget. This event does not apply a later dispatch.`;
    case 'contextSwitchStart':
      return `A context switch begins after ${event.fromProcessId}. The configured overhead is ${ticks(run.configuration.contextSwitchOverhead)}. Switching consumes simulated time without executing a process; the incoming process has not been selected yet.`;
    case 'contextSwitchEnd':
      return 'The context switch completes. No process is executing at this event. Same-time arrivals and the next dispatch are applied by their own events.';
  }
}

export function CpuExplanations({
  run,
  boundary,
}: {
  run: CompletedRun;
  boundary: number;
}) {
  const trace = run.result.trace;
  const available = inspectionAvailability(run) === 'ready';
  const event =
    available && boundary > 0 ? trace?.events[boundary - 1] : undefined;
  const state =
    available && trace?.inspection
      ? inspectionState(trace.inspection, boundary)
      : undefined;
  // Idle time is an interval, not a lifecycle event. Mention only a completed
  // recorded idle interval at the first inspected event at its ending timestamp.
  const idle =
    event && trace?.events[boundary - 2]?.time !== event.time
      ? trace?.intervals.find(
          (interval) => interval.type === 'idle' && interval.end === event.time,
        )
      : undefined;
  return (
    <section
      aria-label="Scheduling explanations"
      className="space-y-4 max-w-prose break-words"
    >
      <h2 className="text-xl font-semibold">Scheduling explanations</h2>

      <div className="space-y-2">
        <h3 className="font-semibold">
          {!available
            ? 'Event explanation unavailable'
            : event
              ? `Event ${count(boundary)} · ${eventLabel(event)} · ${ticks(event.time)}`
              : 'Initial state'}
        </h3>
        {run.configuration.processes.length === 0 ? (
          <p>
            This workload contains no processes, so there is no CPU execution or
            scheduling event to inspect.
          </p>
        ) : !available ? (
          <p>
            Event explanations require a complete, displayable inspection trace.
            Run a simulation again or reduce the workload to inspect its events.
          </p>
        ) : event && state ? (
          <>
            {idle && (
              <p>
                The CPU was idle during [{count(idle.start)}, {count(idle.end)})
                simulated ticks. No process executed during this recorded
                interval.
              </p>
            )}
            <p>
              {eventExplanation(
                event,
                trace?.events.slice(0, boundary - 1) ?? [],
                state,
                run,
              )}
            </p>
          </>
        ) : (
          <p>
            No trace events have been applied yet. This is the state before all
            process arrivals, including arrivals at 0 ticks.
          </p>
        )}
      </div>
      <Disclosure title="Algorithm rules">
        {' '}
        <div className="space-y-2">
          <p>{algorithmOverview(run.configuration.algorithm)}</p>
          <p className="text-label text-secondary">
            These configured rules describe this simulation. Real operating
            systems may use different scheduling rules.
          </p>
        </div>
      </Disclosure>
    </section>
  );
}
