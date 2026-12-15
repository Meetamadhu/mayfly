// Mayfly's Docker guard (docker/docker-guard.mjs): what Mayfly starts passes, anything that could reach outside a
// container is refused, and a long-poll answer (docker run's "wait") reaches the client before its body does.
import assert from "node:assert/strict";
import http from "node:http";
import { buildProblem, containerProblem, createGuard } from "../docker/docker-guard.mjs";

let passed = 0;
function check(condition, name, detail) {
  if (!condition) {
    console.error(`FAIL ${name}`, detail ?? "");
    process.exit(1);
  }
  passed += 1;
  console.log(`ok  ${name}`);
}

// What `docker run` sends for a preview app (scripts/preview-gate.mjs startContainer).
const preview = () => ({
  Image: "mayfly-preview:acme-web-42",
  User: "1000:1000",
  Env: ["PORT=3000"],
  HostConfig: {
    Memory: 536870912,
    PidsLimit: 100,
    CapDrop: ["ALL"],
    SecurityOpt: ["no-new-privileges"],
    ReadonlyRootfs: true,
    Tmpfs: { "/tmp": "rw,size=16m" },
    PortBindings: { "3000/tcp": [{ HostIp: "127.0.0.1", HostPort: "14301" }] },
    NetworkMode: "bridge",
  },
});

check(containerProblem(preview()) === "", "a preview app container passes", containerProblem(preview()));
const bad = [
  ["privileged", (b) => (b.HostConfig.Privileged = true)],
  ["host folder", (b) => (b.HostConfig.Binds = ["/:/host"])],
  ["bind mount", (b) => (b.HostConfig.Mounts = [{ Type: "bind", Source: "/", Target: "/h" }])],
  ["named volume", (b) => (b.HostConfig.Mounts = [{ Type: "volume", Source: "v", Target: "/v" }])],
  ["added rights", (b) => (b.HostConfig.CapAdd = ["SYS_ADMIN"])],
  ["host network", (b) => (b.HostConfig.NetworkMode = "host")],
  ["host processes", (b) => (b.HostConfig.PidMode = "host")],
  ["another container's network", (b) => (b.HostConfig.NetworkMode = "container:mayfly")],
  ["devices", (b) => (b.HostConfig.Devices = [{ PathOnHost: "/dev/sda" }])],
  ["seccomp off", (b) => (b.HostConfig.SecurityOpt = ["seccomp=unconfined"])],
  ["apparmor off", (b) => (b.HostConfig.SecurityOpt = ["apparmor:unconfined"])],
  ["root user", (b) => (b.User = "")],
  ["user 0", (b) => (b.User = "0:0")],
  ["port on every address", (b) => (b.HostConfig.PortBindings["3000/tcp"][0].HostIp = "")],
  ["port on 0.0.0.0", (b) => (b.HostConfig.PortBindings["3000/tcp"][0].HostIp = "0.0.0.0")],
  ["publish all", (b) => (b.HostConfig.PublishAllPorts = true)],
  ["sysctl", (b) => (b.HostConfig.Sysctls = { "net.ipv4.ip_forward": "1" })],
];
for (const [name, change] of bad) {
  const body = preview();
  change(body);
  check(containerProblem(body) !== "", `refused: ${name}`);
}
check(containerProblem({ ...preview(), HostConfig: { ...preview().HostConfig, Mounts: [{ Type: "tmpfs", Target: "/x" }] } }) === "", "tmpfs mounts pass");
check(buildProblem(new URLSearchParams("t=x&memory=1")) === "", "a normal build passes");
check(buildProblem(new URLSearchParams("networkmode=host")) !== "", "refused: build on the host network");

// A fake Docker behind the guard.
const seen = [];
const docker = http.createServer((req, res) => {
  seen.push(`${req.method} ${req.url}`);
  if (req.url.includes("/wait")) {
    // Docker answers "wait" with headers at once and the body when the container stops.
    res.writeHead(200, { "content-type": "application/json" });
    res.flushHeaders();
    setTimeout(() => res.end('{"StatusCode":0}'), 1500);
    return;
  }
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    res.writeHead(201, { "content-type": "application/json" });
    res.end(JSON.stringify({ Id: "abc", got: body.length }));
  });
});
await new Promise((resolve) => docker.listen(0, "127.0.0.1", resolve));
const guard = createGuard({ upstreamHost: "127.0.0.1", upstreamPort: docker.address().port, log: () => {} });
await new Promise((resolve) => guard.listen(0, "127.0.0.1", resolve));
const port = guard.address().port;

function call(method, path, body) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { "content-type": "application/json" } }, (res) => {
      const headersAfter = Date.now() - started;
      let text = "";
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode, text, headersAfter }));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

const ok = await call("POST", "/v1.47/containers/create?name=a", preview());
check(ok.status === 201 && JSON.parse(ok.text).got > 0, "an allowed container reaches Docker with its description", ok);
const refused = await call("POST", "/v1.47/containers/create?name=b", { ...preview(), HostConfig: { Privileged: true } });
check(refused.status === 403 && /privileged/.test(refused.text), "a privileged container never reaches Docker", refused);
check(!seen.some((line) => line.includes("name=b")), "Docker never saw the refused request");
const wait = await call("POST", "/v1.47/containers/abc/wait?condition=next-exit");
check(wait.status === 200 && wait.headersAfter < 1000, "the answer to wait starts at once, before its body", wait);
const exec = await call("POST", "/v1.47/containers/abc/exec", { Cmd: ["sh"] });
check(exec.status === 403, "exec is refused", exec);
const list = await call("GET", "/v1.47/containers/json");
check(list.status === 201, "other requests pass through", list);

guard.close();
docker.close();
assert.ok(passed > 0);
console.log(`${passed} checks passed`);
