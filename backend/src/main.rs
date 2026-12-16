#[tokio::main]
async fn main() {
    let (app, port) = kgnuts_backend::create_app()
        .await
        .expect("Failed to start API");
    let addr = format!("0.0.0.0:{}", port);
    tracing::info!(%addr, "Kishtwar Gold Nuts LLP Rust/Axum API listening");
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("Failed to bind port");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .await
    .expect("Server error");
}
