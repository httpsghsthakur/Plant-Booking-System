fn main() {
    // Windows resolves Node-API via dyn-symbols in the running node.exe.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        napi_build::setup();
    }
}
