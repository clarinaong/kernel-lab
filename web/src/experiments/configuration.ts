import type { createExperimentStore } from './store';
import type { SavedRecord } from '../saved/records';

type State = ReturnType<ReturnType<typeof createExperimentStore>['getState']>;
export function captureConfiguration(
  state: State,
): SavedRecord['configuration'] {
  const config = state[state.module];
  return structuredClone({
    selected: config.selected,
    sweep: config.sweep,
    generator: config.generator,
    settings: {
      quantum: state.cpu.draft.quantum,
      quantums: state.cpu.draft.quantums,
      boost: state.cpu.draft.boost,
      overhead: state.cpu.draft.overhead,
      frames: state.memory.draft.frames,
    },
  });
}
