use axum::{
    body::{to_bytes, Body},
    extract::ConnectInfo,
    http::Request,
    Router,
};
use napi::{bindgen_prelude::Buffer, Error, Result};
use napi_derive::napi;
use std::net::SocketAddr;
use tokio::sync::OnceCell;
use tower::ServiceExt;

static APP: OnceCell<Router> = OnceCell::const_new();

#[napi]
pub async fn initialize() -> Result<()> {
    APP.get_or_try_init(|| async {
        kgnuts_backend::create_app()
            .await
            .map(|(router, _)| router)
            .map_err(Error::from_reason)
    })
    .await?;
    Ok(())
}

#[napi(object)]
pub struct Reply {
    pub status: u32,
    pub headers: Vec<String>,
    pub body: Buffer,
}

#[napi]
pub async fn handle(
    method: String,
    url: String,
    headers: Vec<String>,
    peer: String,
    body: Buffer,
) -> Result<Reply> {
    let app = APP
        .get()
        .ok_or_else(|| Error::from_reason("Not initialized"))?;
    let mut builder = Request::builder().method(method.as_str()).uri(url.as_str());
    for pair in headers.chunks_exact(2) {
        builder = builder.header(pair[0].as_str(), pair[1].as_str());
    }
    if let Ok(ip) = peer.parse() {
        builder = builder.extension(ConnectInfo(SocketAddr::new(ip, 0)));
    }
    let request = builder
        .body(Body::from(body.to_vec()))
        .map_err(|_| Error::from_reason("Invalid request"))?;
    let response = app.clone().oneshot(request).await.unwrap();
    let (parts, stream) = response.into_parts();
    let mut headers = Vec::new();
    for (key, value) in &parts.headers {
        headers.push(key.as_str().to_owned());
        headers.push(
            value
                .to_str()
                .map_err(|_| Error::from_reason("Invalid response header"))?
                .to_owned(),
        );
    }
    let bytes = to_bytes(stream, 32 * 1024 * 1024)
        .await
        .map_err(|_| Error::from_reason("Response too large or interrupted"))?;
    Ok(Reply {
        status: parts.status.as_u16().into(),
        headers,
        body: bytes.to_vec().into(),
    })
}
