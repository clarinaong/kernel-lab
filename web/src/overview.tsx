import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Button } from './components/controls';
import { Icon } from './components/icon';
import { Panel } from './components/panel';
import { createCpuStore } from './cpu/store';
import { CpuTimeline } from './cpu/timeline';
import { eventLabel, inspectionState } from './cpu/inspection-state';
import { ValidationWorkerClient } from './validation/client';

const labs = [
  {
    title: 'CPU Scheduling',
    icon: 'cpu',
    path: '/cpu',
    text: 'Try a shorter Round Robin time slice. Which process finishes first?',
  },
  {
    title: 'Page Replacement',
    icon: 'layers',
    path: '/memory',
    text: 'Try FIFO with three frames, then add a fourth. Do faults go down?',
  },
  {
    title: 'Experiments',
    icon: 'flask',
    path: '/experiments',
    text: 'Run several policies on the same seeded workload and compare their results.',
  },
];
export function Overview() {
  const [store] = useState(createCpuStore);
  const state = useStore(store);
  const worker = useRef<ValidationWorkerClient | null>(null);
  useEffect(
    () => () => {
      store.getState().abandon();
      worker.current?.dispose();
    },
    [store],
  );
  async function next() {
    if (state.status === 'running') return;
    if (!store.getState().completed) {
      await store.getState().run(async (input) => {
        const client =
          worker.current ?? (worker.current = new ValidationWorkerClient());
        try {
          return await client.executeCpu(input, { outputMode: 'trace' });
        } catch (error) {
          client.dispose();
          if (worker.current === client) worker.current = null;
          throw error;
        }
      });
    }
    const current = store.getState();
    if (current.boundary === current.completed?.result.trace?.events.length)
      current.reset();
    else current.step(1);
  }
  const run = state.completed;
  const event = state.boundary
    ? run?.result.trace?.events[state.boundary - 1]
    : undefined;
  const time = event?.time ?? 0;
  const snapshot = run?.result.trace?.inspection
    ? inspectionState(run.result.trace.inspection, state.boundary)
    : undefined;
  const running =
    snapshot?.cpu.type === 'running'
      ? run?.configuration.processes[snapshot.cpu.processIndex]?.id
      : undefined;
  const ready = snapshot?.readyQueues[0] ?? [];
  return (
    <>
      <Panel
        title="Scheduler walkthrough"
        aside={<span className="panel-tag">FCFS · Illustrative</span>}
        className="overview-walkthrough"
      >
        <div className="overview-demo">
          <div className="walkthrough-trace">
            <h3>Which process runs after P1?</h3>
            <p className="walkthrough-description">
              First Come, First Served runs jobs in arrival order. Step through
              the recorded events to see which process gets the core.
            </p>
            {run ? (
              <CpuTimeline run={run} inspectedTime={time} />
            ) : (
              <div className="walkthrough-placeholder">
                <div className="placeholder-core">
                  <Icon name="cpu" size={22} />
                  <span>Core 0</span>
                  <span className="panel-tag">Ready</span>
                </div>
                <p>
                  Start with three processes and follow the scheduler’s
                  decisions.
                </p>
                <div className="example-processes">
                  {state.draft.processes.map((process) => (
                    <span key={process.key}>
                      {process.id}
                      <small>{process.cpuBurst} ticks</small>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="event-console">
              <div className="console-heading">
                <Icon name="terminal" size={16} />
                <h3>Scheduler event</h3>
                <span>t = {time}</span>
              </div>
              <p role="status">
                {state.status === 'running'
                  ? 'Preparing the trace…'
                  : state.error
                    ? state.error.message
                    : event
                      ? eventLabel(event)
                      : 'Start the walkthrough, then step forward or back to inspect a decision.'}
              </p>
            </div>
            <div className="walkthrough-actions">
              <Button
                disabled={state.status === 'running'}
                onClick={() => void next()}
              >
                {run
                  ? state.boundary === run.result.trace?.events.length
                    ? 'Restart walkthrough'
                    : 'Next event'
                  : 'Start walkthrough'}
                <Icon name="arrow" size={16} />
              </Button>
              <Button
                appearance="secondary"
                disabled={!state.boundary}
                onClick={() => state.step(-1)}
              >
                Back
              </Button>
              <a className="text-link" href="#/cpu">
                Open CPU lab
                <Icon name="arrow" size={15} />
              </a>
            </div>
            <details className="example-workload">
              <summary>View example workload</summary>
              <table>
                <caption className="sr-only">
                  Walkthrough processes in simulated ticks
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Process</th>
                    <th scope="col">Arrival</th>
                    <th scope="col">CPU burst</th>
                  </tr>
                </thead>
                <tbody>
                  {state.draft.processes.map((process) => (
                    <tr key={process.key}>
                      <th scope="row">{process.id}</th>
                      <td>{process.arrivalTime}</td>
                      <td>{process.cpuBurst}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>
          <section className="cpu-monitor" aria-label="Walkthrough CPU monitor">
            <div className="console-heading">
              <Icon name="cpu" size={17} />
              <h3>CPU monitor</h3>
              <span>Core 0</span>
            </div>
            <div className="monitor-body">
              <dl>
                <div>
                  <dt>Running process</dt>
                  <dd>{running ?? (snapshot ? 'Idle' : '—')}</dd>
                </div>
                <div>
                  <dt>Simulated time</dt>
                  <dd>
                    {time}
                    <small>ticks</small>
                  </dd>
                </div>
              </dl>
              <p>
                {run
                  ? `Event ${state.boundary} of ${run.result.trace?.events.length ?? 0}`
                  : 'No events inspected'}
              </p>
            </div>
            <div className="monitor-queue">
              <h3>
                Ready queue<span>t = {time}</span>
              </h3>
              {ready.length ? (
                <ol>
                  {ready.map((index) => (
                    <li key={index}>
                      {run?.configuration.processes[index].id}
                    </li>
                  ))}
                </ol>
              ) : (
                <p>
                  {run
                    ? 'No processes waiting'
                    : 'Start the trace to dispatch P1.'}
                </p>
              )}
            </div>
          </section>
        </div>
      </Panel>
      <section className="lab-directory">
        <h2>Pick a lab</h2>
        <ul>
          {labs.map((lab) => (
            <li key={lab.path}>
              <a href={`#${lab.path}`}>
                <Icon name={lab.icon} />
                <strong>{lab.title}</strong>
                <span>{lab.text}</span>
                <Icon name="arrow" size={16} />
              </a>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
