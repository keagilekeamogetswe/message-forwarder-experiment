import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import dotenv from "dotenv";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

dotenv.config({
  path: path.join(repoRoot, ".test.env"),
  override: true,
});

const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

process.env.JWT_ACCESS_TOKEN_PUBLIC_KEY = publicKey;
process.env.JWT_ACCESS_TOKEN_PRIVATE_KEY = privateKey;

const { default: jwt } = await import(
  pathToFileURL(path.join(repoRoot, "utility", "jwt.ts"))
);
const testToken = await jwt.sign(
  { user_id: process.env.WS_TEST_USER_ID ?? "test-user", account_type: "primary" },
  "24h",
  privateKey,
);

const publicDirectory = path.join(repoRoot, "frontend", "public");
const tokenFile = path.join(publicDirectory, "ws-access-token.json");
mkdirSync(publicDirectory, { recursive: true });
writeFileSync(tokenFile, JSON.stringify({ token: testToken }), {
  mode: 0o600,
});

const backendPort = "4000";
const grpcHost = "127.0.0.1";
const grpcPort = process.env.CHAT_GRPC_PORT ?? "50052";
const frontendPort = process.env.TEST_FRONTEND_PORT ?? "3000";
const backendOnly = process.argv.includes("--backend-only");
const childEnv = {
  ...process.env,
  HTTP_PORT: backendPort,
  HTTPS_ENABLED: "false",
  NODE_ENV: "development",
  WS_TEST_AUTH_ENABLED: "true",
  WS_TEST_IDENTITY_OVERRIDE_ENABLED: "false",
  CHAT_GRPC_HOST: grpcHost,
  CHAT_GRPC_PORT: grpcPort,
  NEXT_TELEMETRY_DISABLED: "1",
};
const grpcEnv = {
  ...process.env,
  CHAT_GRPC_PORT: grpcPort,
  NODE_ENV: "development",
};
const frontendEnv = {};
for (const key of [
  "PATH",
  "Path",
  "SystemRoot",
  "WINDIR",
  "COMSPEC",
  "PATHEXT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "LANG",
  "TERM",
]) {
  if (process.env[key]) frontendEnv[key] = process.env[key];
}
frontendEnv.NODE_ENV = "development";
frontendEnv.NEXT_TELEMETRY_DISABLED = "1";

const children = [];
let stopping = false;
function stop(exitCode, signal = "SIGTERM") {
  if (stopping) return;
  stopping = true;
  rmSync(tokenFile, { force: true });

  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null)
      child.kill(signal);
  }

  process.exitCode = exitCode;
  const forceStop = setTimeout(() => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }
  }, 5000);
  forceStop.unref();
}

function track(child) {
  children.push(child);
  child.once("error", (error) => {
    console.error("Failed to start a test service:", error);
    stop(1);
  });
  child.once("exit", (code) => {
    if (!stopping) stop(code ?? 1);
  });
}

function waitForPort(host, port, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`Timed out waiting for gRPC at ${host}:${port}`)),
      timeoutMs,
    );
    const attempt = () => {
      if (stopping) {
        clearTimeout(timeout);
        reject(new Error("Test stack stopped while waiting for gRPC"));
        return;
      }
      const socket = createConnection({ host, port: Number(port) });
      socket.once("connect", () => {
        socket.destroy();
        clearTimeout(timeout);
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (!stopping) setTimeout(attempt, 100);
      });
    };
    attempt();
  });
}

process.once("SIGINT", () => stop(130, "SIGINT"));
process.once("SIGTERM", () => stop(143, "SIGTERM"));

const grpc = spawn(
  process.execPath,
  [
    "--import=tsx",
    "--import=extensionless/register",
    path.join(repoRoot, "server", "app", "grpc.ts"),
  ],
  { cwd: repoRoot, env: grpcEnv, stdio: "inherit" },
);
track(grpc);

try {
  await waitForPort(grpcHost, grpcPort);
} catch (error) {
  console.error(error instanceof Error ? error.message : "gRPC service did not start");
  stop(1);
}

if (!stopping) {
  const backend = spawn(
    process.execPath,
    [
      "--import=tsx",
      "--import=extensionless/register",
      path.join(repoRoot, "server", "app", "index.ts"),
    ],
    { cwd: repoRoot, env: childEnv, stdio: "inherit" },
  );
  track(backend);

}

if (!stopping && !backendOnly) {
  const frontend = spawn(
    process.execPath,
    [
      path.join(
        repoRoot,
        "frontend",
        "node_modules",
        "next",
        "dist",
        "bin",
        "next",
      ),
      "dev",
      "--hostname",
      "localhost",
      "--port",
      frontendPort,
    ],
    { cwd: path.join(repoRoot, "frontend"), env: frontendEnv, stdio: "inherit" },
  );
  track(frontend);
}

if (!stopping) {
  console.log(
    `Test stack: ${backendOnly ? "existing " : ""}frontend http://localhost:${frontendPort}, backend http://localhost:${backendPort}, persistence gRPC ${grpcHost}:${grpcPort}`,
  );
}
