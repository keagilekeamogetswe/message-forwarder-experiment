import { spawn } from "node:child_process";

const common = ["--import=tsx", "--import=extensionless/register"];
const processes = [
  spawn(process.execPath, [...common, "server/app/grpc.ts"], { stdio: "inherit", env: { ...process.env, CHAT_GRPC_PORT: process.env.CHAT_GRPC_PORT ?? "50052" } }),
  spawn(process.execPath, [...common, "server/app/index.ts"], { stdio: "inherit", env: { ...process.env, HTTP_PORT: process.env.HTTP_PORT ?? "4000", HTTPS_ENABLED: process.env.HTTPS_ENABLED ?? "true", CHAT_GRPC_HOST: process.env.CHAT_GRPC_HOST ?? "127.0.0.1", CHAT_GRPC_PORT: process.env.CHAT_GRPC_PORT ?? "50052" } }),
];

let stopping = false;
function stop(signal: NodeJS.Signals = "SIGTERM") {
  if (stopping) return;
  stopping = true;
  for (const child of processes) if (!child.killed) child.kill(signal);
}

process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));
for (const child of processes) {
  child.once("error", (error) => {
    console.error("Unable to launch chat service process:", error);
    process.exitCode = 1;
    stop();
  });
  child.once("exit", (code) => {
    if (!stopping) {
      process.exitCode = code ?? 1;
      stop();
    }
  });
}
