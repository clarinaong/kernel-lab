//! Cooperative execution without a runtime. Dropping a session drops its suspended
//! future and every retained queue, workload and output buffer. A unit is actual
//! loop work, never simulated time; resource and scheduling budgets are separate.
use serde::{Deserialize, Serialize};
use std::{
    cell::RefCell,
    future::Future,
    pin::Pin,
    rc::Rc,
    task::{Context, Poll, Waker},
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ExecutionProgress {
    pub phase: ExecutionPhase,
    pub completed: u64,
    pub total: u64,
    pub preprocessed: u64,
    pub work_units: u64,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ExecutionPhase {
    Preprocessing,
    Execution,
    Finalizing,
}
struct State {
    progress: ExecutionProgress,
    remaining: u64,
    limit: Option<u64>,
}
#[derive(Clone)]
pub(crate) struct Work(Rc<RefCell<State>>);
impl Work {
    pub(crate) fn new(total: u64, limit: Option<u64>) -> Self {
        Self(Rc::new(RefCell::new(State {
            progress: ExecutionProgress {
                phase: ExecutionPhase::Preprocessing,
                completed: 0,
                total,
                preprocessed: 0,
                work_units: 0,
            },
            remaining: 0,
            limit,
        })))
    }
    pub(crate) async fn unit(&self) -> Result<(), ()> {
        std::future::poll_fn(|_| {
            let mut state = self.0.borrow_mut();
            if state.limit == Some(0) {
                return Poll::Ready(Err(()));
            }
            if state.remaining == 0 {
                return Poll::Pending;
            }
            state.remaining -= 1;
            if let Some(limit) = &mut state.limit {
                *limit -= 1;
            }
            state.progress.work_units = state.progress.work_units.saturating_add(1);
            Poll::Ready(Ok(()))
        })
        .await
    }
    pub(crate) fn phase(&self, phase: ExecutionPhase) {
        self.0.borrow_mut().progress.phase = phase;
    }
    pub(crate) fn completed(&self) {
        self.0.borrow_mut().progress.completed += 1;
    }
    pub(crate) fn preprocessed(&self) {
        self.0.borrow_mut().progress.preprocessed += 1;
    }
}

type Suspended<T, E> = Pin<Box<dyn Future<Output = Result<T, E>>>>;

pub struct ExecutionSession<T, E> {
    work: Work,
    future: Option<Suspended<T, E>>,
}
impl<T, E> ExecutionSession<T, E> {
    pub(crate) fn new(work: Work, future: impl Future<Output = Result<T, E>> + 'static) -> Self {
        Self {
            work,
            future: Some(Box::pin(future)),
        }
    }
    /// Runs at most `budget` loop work units. Zero makes no progress. A terminal
    /// result is returned exactly once; afterwards the future is disposed.
    pub fn advance(&mut self, budget: u64) -> Option<Result<T, E>> {
        if budget == 0 {
            return None;
        }
        self.work.0.borrow_mut().remaining = budget;
        let future = self.future.as_mut()?;
        match future
            .as_mut()
            .poll(&mut Context::from_waker(Waker::noop()))
        {
            Poll::Pending => None,
            Poll::Ready(result) => {
                self.future = None;
                Some(result)
            }
        }
    }
    pub fn progress(&self) -> ExecutionProgress {
        self.work.0.borrow().progress.clone()
    }
    pub fn is_finished(&self) -> bool {
        self.future.is_none()
    }
}

pub(crate) fn finish<T, E>(work: Work, future: impl Future<Output = Result<T, E>>) -> Result<T, E> {
    let mut future = std::pin::pin!(future);
    loop {
        work.0.borrow_mut().remaining = u64::MAX;
        if let Poll::Ready(result) = future
            .as_mut()
            .poll(&mut Context::from_waker(Waker::noop()))
        {
            return result;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    struct Retained(Rc<Cell<bool>>);
    impl Drop for Retained {
        fn drop(&mut self) {
            self.0.set(true);
        }
    }
    #[test]
    fn dropping_a_suspended_session_releases_retained_state() {
        let dropped = Rc::new(Cell::new(false));
        let retained = Retained(dropped.clone());
        let work = Work::new(1, None);
        let inside = work.clone();
        let mut session: ExecutionSession<(), ()> = ExecutionSession::new(work, async move {
            inside.unit().await?;
            inside.unit().await?;
            drop(retained);
            Ok(())
        });
        assert!(session.advance(1).is_none());
        assert!(!dropped.get());
        drop(session);
        assert!(dropped.get());
    }
}
