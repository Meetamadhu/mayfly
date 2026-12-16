// Mayfly's only way to Docker. It sits between Mayfly and the Docker socket proxy and refuses any container or
// build that could reach outside its sandbox: privileged mode, host folders or volumes, added rights, the host's
// network or processes, devices, a root user, or ports published on every address. Everything Mayfly itself starts
// (preview apps, their backends, before-start scripts and builds) passes; a bug or a hijacked Mayfly can't use
// Docker to take over the server.
//
// No dependencies: run it with plain Node. Settings (environment):
//   GUARD_LISTEN    where to listen, host:port (default 0.0.0.0:2375; publish it on 127.0.0.1 only)
//   GUARD_UPSTREAM  the Docker socket proxy, host:port (default docker-proxy:2375)
import http from "node:http";
import net from "node:net";

const MAX_BODY = 1024 * 1024;

function hostPort(value, fallbackHost, fallbackPort) {
  const text = String(value ?? "").trim();
  if (!text) return { host: fallbackHost, port: fallbackPort };
  const at = text.lastIndexOf(":");
  if (at < 0) return { host: text, port: fallbackPort };
  return { host: text.slice(0, at) || fallbackHost, port: Number(text.slice(at + 1)) || fallbackPort };
}

const LOCAL_ADDRESSES = new Set(["127.0.0.1", "::1", "localhost"]);
const HOST_NAMESPACES = ["NetworkMode", "PidMode", "IpcMode", "UTSMode", "UsernsMode", "CgroupnsMode"];

/** Why a container create body is refused, or "" when it may go through. */
export function containerProblem(body) {
  if (!body || typeof body !== "object") return "the request isn't a container description";
  const user = String(body.User ?? "").trim();
  const userName = user.split(":")[0];
  if (!user || userName === "0" || userName === "root") return "containers must run as an unprivileged user (--user)";
  const hc = body.HostConfig ?? {};
  if (hc.Privileged) return "privileged containers are not allowed";
  if (Array.isArray(hc.Binds) && hc.Binds.length > 0) return "host folders and volumes (-v) are not allowed";
  if (Array.isArray(hc.Mounts) && hc.Mounts.some((mount) => String(mount?.Type ?? "") !== "tmpfs")) {
    return "only tmpfs mounts are allowed";
  }
  if (Array.isArray(hc.VolumesFrom) && hc.VolumesFrom.length > 0) return "--volumes-from is not allowed";
  if (body.Volumes && Object.keys(body.Volumes).length > 0) return "volumes are not allowed";
  if (Array.isArray(hc.CapAdd) && hc.CapAdd.length > 0) return "added rights (--cap-add) are not allowed";
  if (Array.isArray(hc.Devices) && hc.Devices.length > 0) return "devices are not allowed";
  if (Array.isArray(hc.DeviceRequests) && hc.DeviceRequests.length > 0) return "devices are not allowed";
  if (Array.isArray(hc.DeviceCgroupRules) && hc.DeviceCgroupRules.length > 0) return "device rules are not allowed";
  if (hc.CgroupParent) return "--cgroup-parent is not allowed";
  if (hc.Sysctls && Object.keys(hc.Sysctls).length > 0) return "--sysctl is not allowed";
  for (const field of HOST_NAMESPACES) {
    const mode = String(hc[field] ?? "");
    if (mode === "host" || mode.startsWith("container:")) return `${field} ${mode} is not allowed`;
  }
  if (body.NetworkingConfig?.EndpointsConfig) {
    for (const name of Object.keys(body.NetworkingConfig.EndpointsConfig)) {
      if (name === "host") return "the host network is not allowed";
    }
  }
  const securityOpt = Array.isArray(hc.SecurityOpt) ? hc.SecurityOpt.map(String) : [];
  if (securityOpt.some((option) => /unconfined|^label[:=]disable/i.test(option))) return "turning off security profiles is not allowed";
  for (const bindings of Object.values(hc.PortBindings ?? {})) {
    for (const binding of Array.isArray(bindings) ? bindings : []) {
      const ip = String(binding?.HostIp ?? "").trim();
      if (!LOCAL_ADDRESSES.has(ip)) return "ports may only be published on 127.0.0.1";
    }
  }
  if (hc.PublishAllPorts) return "-P (publish all ports) is not allowed";
  return "";
}

/** Why a build is refused, or "". Builds may not use the host's network or extra rights. */
export function buildProblem(searchParams) {
  const network = String(searchParams.get("networkmode") ?? "");
  if (network === "host" || network.startsWith("container:")) return `build network ${network} is not allowed`;
  if (searchParams.get("extrahosts")) return "build extra hosts are not allowed";
  if (searchParams.get("cgroupparent")) return "build --cgroup-parent is not allowed";
  return "";
}

/** Requests the guard refuses whatever their body: anything that changes a running container's rights. */
function pathProblem(method, pathname) {
  if (method === "POST" && /^\/(v[\d.]+\/)?containers\/[^/]+\/update$/.test(pathname)) return "changing a container's limits is not allowed";
  if (/^\/(v[\d.]+\/)?containers\/[^/]+\/exec$/.test(pathname) || /^\/(v[\d.]+\/)?exec\//.test(pathname)) return "exec is not allowed";
  if (method === "PUT" && /^\/(v[\d.]+\/)?containers\/[^/]+\/archive$/.test(pathname)) return "copying files into containers is not allowed";
  return "";
}

function refuse(res, message) {
  const body = JSON.stringify({ message: `Refused by Mayfly's Docker guard: ${message}` });
  res.writeHead(403, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

export function createGuard({ upstreamHost, upstreamPort, log = console.error }) {
  const forward = (req, res, body) => {
    const headers = { ...req.headers };
    if (body) {
      delete headers["transfer-encoding"];
      headers["content-length"] = String(body.length);
    }
    const upstream = http.request(
      { host: upstreamHost, port: upstreamPort, method: req.method, path: req.url, headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.headers);
        // Send the headers now: `docker run` waits for the answer to "wait" before it starts the container, and Docker
        // sends that answer's body only when the container stops.
        res.flushHeaders();
        answer.pipe(res);
      },
    );
    upstream.on("error", (error) => {
      if (!res.headersSent) refuse(res, `Docker isn't answering (${error.code ?? error.message})`);
      else res.destroy();
    });
    if (body) upstream.end(body);
    else req.pipe(upstream);
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://docker");
    const method = req.method ?? "GET";
    if (process.env.GUARD_DEBUG) log(`[docker-guard] ${method} ${req.url} ${JSON.stringify(req.headers)}`);
    const blocked = pathProblem(method, url.pathname);
    if (blocked) {
      log(`[docker-guard] refused ${method} ${url.pathname}: ${blocked}`);
      req.resume();
      refuse(res, blocked);
      return;
    }
    if (method === "POST" && /^\/(v[\d.]+\/)?build$/.test(url.pathname)) {
      const problem = buildProblem(url.searchParams);
      if (problem) {
        log(`[docker-guard] refused build: ${problem}`);
        req.resume();
        refuse(res, problem);
        return;
      }
    }
    if (method === "POST" && /^\/(v[\d.]+\/)?containers\/create$/.test(url.pathname)) {
      const chunks = [];
      let size = 0;
      let tooBig = false;
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) tooBig = true;
        else chunks.push(chunk);
      });
      req.on("end", () => {
        if (tooBig) {
          refuse(res, "the container description is too large");
          return;
        }
        const body = Buffer.concat(chunks);
        let parsed;
        try {
          parsed = JSON.parse(body.toString("utf8"));
        } catch {
          refuse(res, "the container description isn't valid JSON");
          return;
        }
        const problem = containerProblem(parsed);
        if (problem) {
          log(`[docker-guard] refused container ${url.searchParams.get("name") ?? ""}: ${problem}`);
          refuse(res, problem);
          return;
        }
        forward(req, res, body);
      });
      return;
    }
    forward(req, res, null);
  });

  // `docker run` attaches to the container's output over an upgraded connection: pass those through as raw bytes.
  server.on("upgrade", (req, socket, head) => {
    if (process.env.GUARD_DEBUG) log(`[docker-guard] upgrade ${req.method} ${req.url}`);
    const url = new URL(req.url ?? "/", "http://docker");
    const blocked = pathProblem(req.method ?? "GET", url.pathname);
    if (blocked) {
      socket.end(`HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`);
      return;
    }
    const upstream = net.connect(upstreamPort, upstreamHost, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head?.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    const close = () => {
      upstream.destroy();
      socket.destroy();
    };
    upstream.on("error", close);
    socket.on("error", close);
  });

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const listen = hostPort(process.env.GUARD_LISTEN, "0.0.0.0", 2375);
  const upstream = hostPort(process.env.GUARD_UPSTREAM, "docker-proxy", 2375);
  createGuard({ upstreamHost: upstream.host, upstreamPort: upstream.port }).listen(listen.port, listen.host, () => {
    console.log(`[docker-guard] listening on ${listen.host}:${listen.port}, passing allowed requests to ${upstream.host}:${upstream.port}`);
  });
}
