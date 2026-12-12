//! Rust-only projection of recorded lifecycle events using the engine's queue
//! operations. Dispatches are checked against the recorded dispatch, never chosen
//! independently by a browser. This runs once when producing a trace.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum CpuProcessStatus {
    NotArrived,
    Ready,
    Running,
    Completed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum CpuStatus {
    Idle,
    Running { process_index: usize },
    ContextSwitch,
}

/// Indices refer to the successful workload's original process order.
/// Queue metadata is null for not-arrived and completed processes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CpuProcessState {
    pub process_index: usize,
    pub state: CpuProcessStatus,
    pub remaining_time: u64,
    pub queue_level: Option<u64>,
    pub remaining_budget: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CpuState {
    pub cpu: CpuStatus,
    /// Exact dispatch order, one queue for non-MLFQ policies; MLFQ highest first.
    pub ready_queues: Vec<Vec<usize>>,
    pub processes: Vec<CpuProcessState>,
}

/// Explicit splice into one ready queue. Apply changes in listed order;
/// positions and inserted process indices are authoritative Rust output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CpuQueueChange {
    pub queue_level: usize,
    pub start: usize,
    pub delete_count: usize,
    pub insert: Vec<usize>,
}

/// Apply process replacements by process_index and ready queue splices in order.
/// No policy, timing, or queue-order calculation is needed by consumers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CpuStateChange {
    pub cpu: CpuStatus,
    pub processes: Vec<CpuProcessState>,
    pub ready_queue_changes: Vec<CpuQueueChange>,
}

/// Initial state precedes all arrivals, including time-zero arrivals. changes[i]
/// is immediately after events[i], preserving same-time event order. Expiration
/// includes requeueing; a following queueLevelChange applies demotion and budget
/// renewal at that boundary. At the lowest level (no level-change event), renewal
/// occurs at expiration. queueDispatch is metadata for dispatch. A boost
/// requeues a running process immediately; its priorityPreemption is metadata.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CpuInspection {
    pub initial: CpuState,
    pub changes: Vec<CpuStateChange>,
}

// Also bound inspection retention for native callers with unlimited execution.
// Charge every state/change, process replacement, queue level/splice, and inserted queued index;
// browser callers additionally consume their existing shared trace-record budget.
const INSPECTION_RECORD_LIMIT: usize = 100_000;
struct Budget<'a> {
    remaining: usize,
    limits: &'a mut Option<CpuExecutionLimits>,
}
impl Budget<'_> {
    fn work(&mut self, count: usize) -> Result<(), ExecutionError> {
        if let Some(limits) = self.limits {
            limits.scheduling_steps = limits
                .scheduling_steps
                .checked_sub(count as u64)
                .ok_or(ExecutionError::ExecutionLimitExceeded {})?;
        }
        Ok(())
    }
    fn charge(&mut self, count: usize) -> Result<(), ExecutionError> {
        self.remaining = self
            .remaining
            .checked_sub(count)
            .ok_or(ExecutionError::ExecutionLimitExceeded {})?;
        if let Some(limits) = self.limits {
            limits.trace_records = limits
                .trace_records
                .checked_sub(count)
                .ok_or(ExecutionError::ExecutionLimitExceeded {})?;
        }
        Ok(())
    }
}

fn ordered(ready: &ReadyQueue, budget: &mut Budget<'_>) -> Result<Vec<Vec<usize>>, ExecutionError> {
    let (levels, count) = match ready {
        ReadyQueue::Priority(queue) => (1, queue.len()),
        ReadyQueue::Fifo(queue) => (1, queue.len()),
        ReadyQueue::Mlfq { queues, .. } => (queues.len(), queues.iter().map(VecDeque::len).sum()),
    };
    budget.work(levels + count)?;
    Ok(match ready {
        ReadyQueue::Priority(queue) => {
            let mut queue = queue.clone();
            let mut order = Vec::with_capacity(count);
            while let Some(Reverse((_, _, index))) = queue.pop() {
                order.push(index);
            }
            vec![order]
        }
        ReadyQueue::Fifo(queue) => vec![queue.iter().copied().collect()],
        ReadyQueue::Mlfq { queues, .. } => queues
            .iter()
            .map(|queue| queue.iter().copied().collect())
            .collect(),
    })
}

fn update(
    states: &mut [CpuProcessState],
    index: usize,
    state: CpuProcessStatus,
    remaining: &[u64],
    ready: &ReadyQueue,
) {
    let metadata = if matches!(state, CpuProcessStatus::Ready | CpuProcessStatus::Running) {
        ready.queue_state(index)
    } else {
        None
    };
    states[index] = CpuProcessState {
        process_index: index,
        state,
        remaining_time: remaining[index],
        queue_level: metadata.map(|value| value.0),
        remaining_budget: metadata.map(|value| value.1),
    };
}

pub(super) fn build(
    workload: &CpuWorkload,
    policy: SelectionPolicy<'_>,
    events: &[CpuEvent],
    limits: &mut Option<CpuExecutionLimits>,
) -> Result<CpuInspection, ExecutionError> {
    let invalid = || ExecutionError::InvalidAggregateState {};
    let mut budget = Budget {
        remaining: INSPECTION_RECORD_LIMIT,
        limits,
    };
    let queue_levels = match policy {
        SelectionPolicy::Mlfq { time_quantums } => time_quantums.len(),
        _ => 1,
    };
    budget.charge(1 + workload.processes.len() + queue_levels)?;
    let mut ready = ReadyQueue::new(policy, workload.processes.len());
    let mut remaining: Vec<_> = workload
        .processes
        .iter()
        .map(|process| process.cpu_burst)
        .collect();
    let mut states: Vec<_> = remaining
        .iter()
        .enumerate()
        .map(|(index, &remaining_time)| CpuProcessState {
            process_index: index,
            state: CpuProcessStatus::NotArrived,
            remaining_time,
            queue_level: None,
            remaining_budget: None,
        })
        .collect();
    let mut previous_queues = ordered(&ready, &mut budget)?;
    let initial = CpuState {
        cpu: CpuStatus::Idle,
        ready_queues: previous_queues.clone(),
        processes: states.clone(),
    };
    let indices: BTreeMap<_, _> = workload
        .processes
        .iter()
        .enumerate()
        .map(|(index, process)| (process.id.as_str(), index))
        .collect();
    let index_of = |id: &str| indices.get(id).copied().ok_or_else(invalid);
    let mut cpu = CpuStatus::Idle;
    let mut time = 0;
    let mut changes = Vec::new();
    for (event_index, event) in events.iter().enumerate() {
        budget.charge(1)?;
        let event_time = match event {
            CpuEvent::Arrival { time, .. }
            | CpuEvent::Dispatch { time, .. }
            | CpuEvent::Completion { time, .. }
            | CpuEvent::Preemption { time, .. }
            | CpuEvent::QuantumExpiration { time, .. }
            | CpuEvent::QueueDispatch { time, .. }
            | CpuEvent::QueueLevelChange { time, .. }
            | CpuEvent::PriorityPreemption { time, .. }
            | CpuEvent::PriorityBoost { time, .. }
            | CpuEvent::ContextSwitchStart { time, .. }
            | CpuEvent::ContextSwitchEnd { time } => *time,
        };
        let mut changed = BTreeSet::new();
        if let CpuStatus::Running {
            process_index: index,
        } = cpu
        {
            let elapsed = event_time.checked_sub(time).ok_or_else(invalid)?;
            remaining[index] = remaining[index].checked_sub(elapsed).ok_or_else(invalid)?;
            ready.consume_budget(index, elapsed).ok_or_else(invalid)?;
            if elapsed > 0 {
                changed.insert(index);
            }
        }
        time = event_time;
        let mut queue_changed = false;
        match event {
            CpuEvent::Arrival { process_id, .. } => {
                let index = index_of(process_id)?;
                ready.push(policy, &workload.processes[index], index, remaining[index]);
                update(
                    &mut states,
                    index,
                    CpuProcessStatus::Ready,
                    &remaining,
                    &ready,
                );
                changed.insert(index);
                queue_changed = true;
            }
            CpuEvent::Dispatch { process_id, .. } => {
                let index = index_of(process_id)?;
                if ready.pop() != Some(index) {
                    return Err(invalid());
                }
                cpu = CpuStatus::Running {
                    process_index: index,
                };
                update(
                    &mut states,
                    index,
                    CpuProcessStatus::Running,
                    &remaining,
                    &ready,
                );
                changed.insert(index);
                queue_changed = true;
            }
            CpuEvent::Completion { process_id, .. } => {
                let index = index_of(process_id)?;
                if remaining[index] != 0 {
                    return Err(invalid());
                }
                cpu = CpuStatus::Idle;
                update(
                    &mut states,
                    index,
                    CpuProcessStatus::Completed,
                    &remaining,
                    &ready,
                );
                changed.insert(index);
            }
            CpuEvent::QuantumExpiration { process_id, .. } => {
                let index = index_of(process_id)?;
                let demotion_follows = matches!(events.get(event_index + 1), Some(CpuEvent::QueueLevelChange { process_id: next, .. }) if next == process_id);
                if !demotion_follows {
                    let _ = ready.renew_budget(policy, index);
                }
                ready.push(policy, &workload.processes[index], index, remaining[index]);
                cpu = CpuStatus::Idle;
                update(
                    &mut states,
                    index,
                    CpuProcessStatus::Ready,
                    &remaining,
                    &ready,
                );
                changed.insert(index);
                queue_changed = true;
            }
            CpuEvent::Preemption { process_id, .. }
            | CpuEvent::PriorityPreemption { process_id, .. } => {
                let index = index_of(process_id)?;
                if matches!(cpu, CpuStatus::Running { process_index } if process_index == index) {
                    ready.push_preempted(
                        policy,
                        &workload.processes[index],
                        index,
                        remaining[index],
                    );
                    cpu = CpuStatus::Idle;
                    update(
                        &mut states,
                        index,
                        CpuProcessStatus::Ready,
                        &remaining,
                        &ready,
                    );
                    changed.insert(index);
                    queue_changed = true;
                }
            }
            CpuEvent::PriorityBoost {
                queue_order,
                remaining_budget,
                ..
            } => {
                let ReadyQueue::Mlfq {
                    queues,
                    levels,
                    budgets,
                } = &mut ready
                else {
                    return Err(invalid());
                };
                for queue in queues.iter_mut() {
                    queue.clear();
                }
                for id in queue_order {
                    let index = index_of(id)?;
                    levels[index] = 0;
                    budgets[index] = *remaining_budget;
                    queues[0].push_back(index);
                    changed.insert(index);
                    states[index].state = CpuProcessStatus::Ready;
                }
                if matches!(cpu, CpuStatus::Running { .. }) {
                    cpu = CpuStatus::Idle;
                }
                queue_changed = true;
            }
            CpuEvent::ContextSwitchStart { .. } => cpu = CpuStatus::ContextSwitch,
            CpuEvent::ContextSwitchEnd { .. } => cpu = CpuStatus::Idle,
            CpuEvent::QueueLevelChange {
                process_id,
                to_queue,
                remaining_budget,
                ..
            } => {
                let index = index_of(process_id)?;
                if let ReadyQueue::Mlfq { queues, levels, .. } = &mut ready {
                    queues[levels[index]].retain(|&queued| queued != index);
                } else {
                    return Err(invalid());
                }
                let (_, level, budget) = ready.renew_budget(policy, index).ok_or_else(invalid)?;
                if level != *to_queue || budget != *remaining_budget {
                    return Err(invalid());
                }
                ready.push(policy, &workload.processes[index], index, remaining[index]);
                update(
                    &mut states,
                    index,
                    CpuProcessStatus::Ready,
                    &remaining,
                    &ready,
                );
                changed.insert(index);
                queue_changed = true;
            }
            CpuEvent::QueueDispatch { .. } => {}
        }
        budget.charge(changed.len())?;
        let processes = changed
            .into_iter()
            .map(|index| {
                let status = states[index].state;
                update(&mut states, index, status, &remaining, &ready);
                states[index].clone()
            })
            .collect();
        let mut ready_queue_changes = Vec::new();
        if queue_changed {
            let next = ordered(&ready, &mut budget)?;
            for (queue_level, (before, after)) in previous_queues.iter().zip(&next).enumerate() {
                let prefix = before.iter().zip(after).take_while(|(a, b)| a == b).count();
                let suffix = before[prefix..]
                    .iter()
                    .rev()
                    .zip(after[prefix..].iter().rev())
                    .take_while(|(a, b)| a == b)
                    .count();
                if prefix + suffix < before.len() || prefix + suffix < after.len() {
                    budget.charge(1 + after.len() - prefix - suffix)?;
                    ready_queue_changes.push(CpuQueueChange {
                        queue_level,
                        start: prefix,
                        delete_count: before.len() - prefix - suffix,
                        insert: after[prefix..after.len() - suffix].to_vec(),
                    });
                }
            }
            previous_queues = next;
        }
        changes.push(CpuStateChange {
            cpu: cpu.clone(),
            processes,
            ready_queue_changes,
        });
    }
    Ok(CpuInspection { initial, changes })
}
