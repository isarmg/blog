use crate::server_runtime::http1::{
    AcceptBackoff, WriteIdleTimeout, accept_with_backoff, log_connection_error,
};
use crate::server_runtime::{
    BoundListeners, Error, LifecycleParticipant, ProcessSignals, RuntimeHandle, ServerRuntime,
    ShutdownFailure, ShutdownLimits, ShutdownPhase, ShutdownReport, request_service,
    wait_for_shutdown,
};
use axum::{body::Body, extract::Request, response::Response};
use futures::{
    FutureExt,
    future::{Either, FusedFuture},
};
use hyper::{body::Incoming, server::conn::http1, service::service_fn};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::{
    convert::Infallible,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tokio::sync::Semaphore;
use tokio_util::{sync::CancellationToken, task::TaskTracker};
use tower::{Service, ServiceExt};

#[derive(Clone, Copy, Debug)]
pub struct Http1Limits {
    pub max_connections: usize,
    pub header_read_timeout: Duration,
    pub max_buffer_bytes: usize,
    pub write_idle_timeout: Duration,
}
impl Default for Http1Limits {
    fn default() -> Self {
        Self {
            max_connections: 1024,
            header_read_timeout: Duration::from_secs(10),
            max_buffer_bytes: 64 * 1024,
            write_idle_timeout: Duration::from_secs(30),
        }
    }
}

pub struct HttpServer {
    pub listeners: BoundListeners,
    pub limits: Http1Limits,
    pub shutdown_limits: ShutdownLimits,
    pub signals: ProcessSignals,
    pub participant: Option<Arc<dyn LifecycleParticipant>>,
}
impl HttpServer {
    #[must_use]
    pub fn new(listeners: BoundListeners, signals: ProcessSignals) -> Self {
        Self {
            listeners,
            signals,
            limits: Http1Limits::default(),
            shutdown_limits: ShutdownLimits::default(),
            participant: None,
        }
    }
}

impl ServerRuntime {
    /// The sole process HTTP entry point. The Tower service may wrap an Axum
    /// Router with a product-owned raw-URI validator, before routing happens.
    /// # Errors
    /// The limits are invalid, a listener or critical task fails, or shutdown cannot finish safely.
    /// # Panics
    /// The connection quota unexpectedly closes or a shutdown phase lock is poisoned.
    pub async fn serve<S>(self, mut server: HttpServer, service: S) -> Result<ShutdownReport, Error>
    where
        S: Service<Request, Response = Response, Error = Infallible>
            + Clone
            + Send
            + Sync
            + 'static,
        S::Future: Send,
    {
        let limits = server.limits;
        let capacity = u32::try_from(limits.max_connections)
            .map_err(|_| Error::InvalidDescriptor("HTTP/1 or shutdown limits"))?;
        if capacity == 0
            || limits.max_connections > Semaphore::MAX_PERMITS
            || limits.max_buffer_bytes < 8192
            || limits.header_read_timeout.is_zero()
            || limits.write_idle_timeout.is_zero()
            || server.shutdown_limits.grace.is_zero()
            || server.shutdown_limits.forced.is_zero()
        {
            return Err(Error::InvalidDescriptor("HTTP/1 or shutdown limits"));
        }
        crate::server_runtime::install_panic_hook();
        let handle = self.handle();
        let logging_service = handle.state.read().await.product.id.clone();
        let mut runtime_shutdown = handle.shutdown_signal();
        let stop = CancellationToken::new();
        if *runtime_shutdown.borrow() {
            stop.cancel();
        }
        let force = CancellationToken::new();
        let listeners = TaskTracker::new();
        let connections = TaskTracker::new();
        let slots = Arc::new(Semaphore::new(limits.max_connections));
        // Initial health checks precede the first accept; no partially ready
        // application is advertised during state recovery.
        self.refresh_health().await;
        let runtime = self.run_until_shutdown().fuse();
        tokio::pin!(runtime);
        for listener in server.listeners.listeners.drain(..) {
            let (stop, force, slots, connections, service) = (
                stop.clone(),
                force.clone(),
                slots.clone(),
                connections.clone(),
                request_service(service.clone()),
            );
            let label = listener.get_ref().local_addr()?.to_string();
            let logging_service = logging_service.clone();
            listeners.spawn(async move {
                let mut backoff = AcceptBackoff::default();
                while let Some((socket, permit)) = accept_with_backoff(
                    &listener,
                    &logging_service,
                    &label,
                    &stop,
                    &slots,
                    &mut backoff,
                )
                .await
                {
                    connections.spawn(serve_connection(
                        socket,
                        logging_service.clone(),
                        service.clone(),
                        limits,
                        stop.clone(),
                        force.clone(),
                        permit,
                    ));
                }
            });
        }
        listeners.close();
        let mut listeners_failed = false;
        tokio::select! {
            biased;
            result = server.signals.recv() => { result?; handle.shutdown(); },
            () = wait_for_shutdown(&mut runtime_shutdown) => {},
            () = &mut runtime => { handle.shutdown(); },
            () = listeners.wait() => { listeners_failed = true; handle.shutdown(); },
        }
        handle.state.write().await.shutting_down = true;
        stop.cancel();
        if let Some(participant) = &server.participant {
            participant.quiesce();
        }
        listeners.wait().await;
        connections.close();
        server
            .finish(
                handle,
                runtime,
                connections,
                ConnectionQuota { slots, capacity },
                force,
                listeners_failed,
            )
            .await
    }
}

struct ConnectionQuota {
    slots: Arc<Semaphore>,
    capacity: u32,
}

impl HttpServer {
    async fn finish(
        mut self,
        handle: RuntimeHandle,
        mut runtime: impl FusedFuture<Output = ()> + Unpin,
        connections: TaskTracker,
        quota: ConnectionQuota,
        force: CancellationToken,
        listeners_failed: bool,
    ) -> Result<ShutdownReport, Error> {
        let ConnectionQuota { slots, capacity } = quota;
        let phase = std::sync::Mutex::new(ShutdownPhase::DrainingRequests);
        let participant = self.participant.clone();
        let drain = async {
            // A paused runtime health probe may itself hold a product request
            // admission guard. Poll its shutdown alongside request draining;
            // waiting for the product gate first would deadlock that probe.
            tokio::join!(
                async {
                    connections.wait().await;
                    if let Some(participant) = &participant {
                        participant.drain_requests().await;
                    }
                },
                async {
                    if !runtime.is_terminated() {
                        (&mut runtime).await;
                    }
                },
            );
            // All background and request producers have now ended; only then
            // is it safe to close durable commit registration.
            // Upgraded sockets also own connection capacity until their real
            // I/O object drops, not merely until the HTTP handshake returns.
            let all_sockets = slots
                .acquire_many(capacity)
                .await
                .expect("connection quota remains open");
            // This is a barrier, not an active connection. Release it before
            // commit draining so incomplete reports count real sockets only.
            drop(all_sockets);
            *phase.lock().expect("phase lock") = ShutdownPhase::DrainingCommits;
            if let Some(participant) = &participant {
                participant.drain_commits().await;
            }
            *phase.lock().expect("phase lock") = ShutdownPhase::ClosingState;
            if let Some(participant) = &participant {
                participant
                    .close_state()
                    .await
                    .map_err(Error::StateCloseFailed)?;
            }
            Ok::<_, Error>(())
        };
        tokio::pin!(drain);
        let first = tokio::select! {
            result = &mut drain => Some(result),
            () = tokio::time::sleep(self.shutdown_limits.grace) => None,
            _ = self.signals.recv() => None,
        };
        let clean = if let Some(result) = first {
            result?;
            true
        } else {
            *phase.lock().expect("phase lock") = ShutdownPhase::CancellingOrdinaryWork;
            force.cancel();
            if let Some(participant) = &self.participant {
                participant.cancel_ordinary_work();
            }
            tokio::select! {
                result = &mut drain => { result?; true },
                () = tokio::time::sleep(self.shutdown_limits.forced) => false,
                _ = self.signals.recv() => false,
            }
        };
        let (ordinary, commits) = self
            .participant
            .as_ref()
            .map_or((0, 0), |p| p.active_tasks());
        let background = handle
            .diagnostics()
            .await
            .tasks
            .values()
            .filter(|task| task.state == crate::server_runtime::TaskState::Running)
            .count();
        let report = ShutdownReport {
            clean,
            phase: if clean {
                ShutdownPhase::Stopped
            } else {
                *phase.lock().expect("phase lock")
            },
            unfinished_connections: self.limits.max_connections - slots.available_permits(),
            unfinished_ordinary_work: ordinary + background,
            unfinished_commits: commits,
        };
        if !clean {
            return Err(Error::ShutdownIncomplete(ShutdownFailure {
                report,
                _retained: self.participant,
            }));
        }
        if listeners_failed {
            return Err(Error::ListenersStopped);
        }
        if !handle.health().await.live {
            return Err(Error::CriticalTaskStopped);
        }
        Ok(report)
    }
}

fn chunked_before_final_coding(headers: &http::HeaderMap) -> bool {
    fn chunked(coding: &[u8]) -> bool {
        let end = coding
            .iter()
            .position(|&byte| byte == b';')
            .unwrap_or(coding.len());
        coding[..end].trim_ascii().eq_ignore_ascii_case(b"chunked")
    }

    let mut fields = headers
        .get_all(http::header::TRANSFER_ENCODING)
        .iter()
        .peekable();
    while let Some(field) = fields.next() {
        let bytes = field.as_bytes();
        let mut start = 0;
        let mut quoted = false;
        let mut escaped = false;
        for (index, &byte) in bytes.iter().enumerate() {
            if escaped {
                escaped = false;
                continue;
            }
            match byte {
                b'\\' if quoted => escaped = true,
                b'"' => quoted = !quoted,
                b',' if !quoted => {
                    if chunked(&bytes[start..index]) {
                        return true;
                    }
                    start = index + 1;
                }
                _ => {}
            }
        }
        if fields.peek().is_some() && chunked(&bytes[start..]) {
            return true;
        }
    }
    false
}

async fn serve_connection<S>(
    socket: tokio::net::TcpStream,
    logging_service: String,
    service: S,
    limits: Http1Limits,
    stop: CancellationToken,
    force: CancellationToken,
    permit: tokio::sync::OwnedSemaphorePermit,
) where
    S: Service<Request, Response = Response, Error = Infallible> + Clone + Send + 'static,
    S::Future: Send,
{
    let seen = Arc::new(AtomicBool::new(false));
    let observed = seen.clone();
    let service = service_fn(move |request: hyper::Request<Incoming>| {
        // RFC 9112 requires chunked to be applied only once and as the final coding.
        if chunked_before_final_coding(request.headers()) {
            let response = Response::builder()
                .status(http::StatusCode::BAD_REQUEST)
                .header(http::header::CONNECTION, "close")
                .body(Body::empty())
                .expect("constant protocol error response");
            return Either::Left(std::future::ready(Ok(response)));
        }
        observed.store(true, Ordering::Relaxed);
        let request = request.map(Body::new);
        Either::Right(service.clone().oneshot(request))
    });
    let mut builder = http1::Builder::new();
    builder
        .timer(TokioTimer::new())
        .header_read_timeout(limits.header_read_timeout)
        .max_buf_size(limits.max_buffer_bytes);
    let socket = WriteIdleTimeout::new(socket, limits.write_idle_timeout, permit, force.clone());
    let connection = builder
        .serve_connection(TokioIo::new(socket), service)
        .with_upgrades();
    tokio::pin!(connection);
    let result = tokio::select! {
        () = force.cancelled() => return,
        () = stop.cancelled() => {
            connection.as_mut().graceful_shutdown();
            tokio::select! { () = force.cancelled() => return, result = &mut connection => result }
        },
        result = &mut connection => result,
    };
    if let Err(error) = result {
        log_connection_error(&logging_service, seen.load(Ordering::Relaxed), &error);
    }
}

#[path = "../../../../test/application/unit/server_runtime/transport/tests.rs"]
#[cfg(test)]
mod tests;
