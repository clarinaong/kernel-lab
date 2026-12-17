import { Panel } from './components/panel';

const cpuPolicies = [
  [
    'FCFS',
    'First Come, First Served runs ready processes in arrival order, without preemption.',
  ],
  [
    'SJF',
    'Shortest Job First chooses the shortest CPU burst among ready processes and runs it to completion.',
  ],
  [
    'SRTF',
    'Shortest Remaining Time First can preempt a running process when a shorter remaining job is ready.',
  ],
  [
    'Round Robin',
    'Each ready process gets a time slice. Unfinished processes rejoin the back of the queue.',
  ],
  [
    'MLFQ',
    'Processes move between priority queues with configurable time slices. An optional priority boost returns processes to the highest-priority queue.',
  ],
];
const memoryPolicies = [
  [
    'FIFO',
    'First In, First Out evicts the page that has been resident the longest.',
  ],
  [
    'LRU',
    'Least Recently Used evicts the page whose last access is farthest in the past.',
  ],
  [
    'Optimal',
    'Uses future references to evict the page needed farthest in the future. This is a theoretical offline baseline.',
  ],
  [
    'Clock',
    'A moving hand gives referenced frames a second chance, clearing reference bits while scanning for a victim.',
  ],
];
export function DocumentationScreen() {
  return (
    <div className="documentation-grid">
      {[
        ['CPU policies', cpuPolicies],
        ['Page policies', memoryPolicies],
      ].map(([title, policies]) => (
        <Panel key={String(title)} title={String(title)}>
          <dl className="policy-notes">
            {(policies as string[][]).map(([name, text]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      ))}
      <Panel title="Units and metrics">
        <p>
          Waiting is time spent ready but not running. Turnaround is completion
          minus arrival; response is first execution minus arrival. CPU
          utilization is busy time divided by total simulated time. A page fault
          means the requested page was not resident.
        </p>
        <p>
          CPU durations use simulated ticks. Memory references describe access
          order, not elapsed time. Completed-run metrics summarize the finished
          run; playback changes the inspected position without changing those
          totals.
        </p>
      </Panel>
      <Panel title="Reproduce a comparison">
        <p>
          Choose algorithms in Experiments and use the same manual workload or a
          seeded generator. JSON exports include the exact workload, settings,
          and results. CSV exports contain one result row per algorithm job.
        </p>
        <p>
          Saved experiments stay in this browser and site through IndexedDB.
          They are not synced or backed up. Clearing browser data or changing
          origin can make them unavailable.
        </p>
        <a href="#/experiments" className="text-link">
          Open experiments
        </a>
      </Panel>
      <Panel title="What KernelLab models">
        <p>
          KernelLab models one CPU core with a single CPU burst per process,
          configurable scheduling overhead, and page replacement over an
          explicit reference string. I/O, multicore scheduling, and your real
          operating system are outside the simulation.
        </p>
        <p>
          Simulation and persistence run locally in your browser. Navigation
          between labs resets their unsaved configuration; save comparison
          results when you want to return to them.
        </p>
      </Panel>
    </div>
  );
}
