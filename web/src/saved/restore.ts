import { createExperimentStore } from '../experiments/store';
import type { ValidationWorkerClient } from '../validation/client';
import type { SavedRecord } from './records';

export async function validateRestoredInputs(
  record: SavedRecord,
  client: Pick<
    ValidationWorkerClient,
    'validateCpuInput' | 'validateMemoryInput'
  >,
) {
  // Rebuild configuration through the existing parsers; never regenerate or run.
  createExperimentStore().getState().restore(record);
  const { snapshot, rows } = record.comparison;
  for (let index = 0; index < snapshot.inputs.length; index++) {
    const result =
      snapshot.module === 'cpu'
        ? await client.validateCpuInput(snapshot.inputs[index])
        : await client.validateMemoryInput(snapshot.inputs[index]);
    if (
      result.status !== 'valid' &&
      !(result.status === 'invalid' && rows[index].status === 'failed')
    )
      throw new Error(
        'Saved inputs no longer pass current engine validation. The record has been kept and can be deleted.',
      );
  }
}
