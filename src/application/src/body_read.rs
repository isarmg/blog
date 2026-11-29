//! Bounded, cooperative collection for small JSON bodies.

use axum::{BoxError, body::Body};
use bytes::{Bytes, BytesMut};
use http_body_util::{BodyExt, LengthLimitError, Limited};

#[derive(Debug, thiserror::Error)]
pub(crate) enum ReadBodyError {
    #[error("HTTP body exceeds its byte limit")]
    TooLarge,
    #[error("could not read an HTTP body frame")]
    Frame(#[source] BoxError),
}

pub(crate) async fn bounded_bytes(body: Body, limit: usize) -> Result<Bytes, ReadBodyError> {
    let mut body = Limited::new(body, limit);
    let mut output = BytesMut::new();
    while let Some(frame) = body.frame().await {
        // A stream of ready, empty frames still spends scheduler budget.
        tokio::task::consume_budget().await;
        match frame {
            Ok(frame) => {
                if let Ok(data) = frame.into_data() {
                    output.extend_from_slice(&data);
                }
            }
            Err(error) if error.is::<LengthLimitError>() => return Err(ReadBodyError::TooLarge),
            Err(error) => return Err(ReadBodyError::Frame(error)),
        }
    }
    Ok(output.freeze())
}
