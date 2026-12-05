using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  services = [
    (name = "client", worker = (
      modules = [(name = "worker.bundle.mjs", esModule = embed "worker.bundle.mjs")],
      compatibilityDate = "2026-10-01",
      globalOutbound = "upstream"
    )),
    (name = "upstream", worker = (
      modules = [(name = "upstream.mjs", esModule = embed "upstream.mjs")],
      compatibilityDate = "2026-10-01"
    ))
  ]
);
