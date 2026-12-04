import { fork, type ChildProcess } from "node:child_process";
import { createConnection, createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../app/index.ts",
);
const grpcServerPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../app/grpc.ts",
);
const grpcChildren = new WeakMap<ChildProcess, ChildProcess>();

async function getFreePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const address = listener.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not allocate a port for the test gRPC service");
  }
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => error ? reject(error) : resolve()),
  );
  return address.port;
}

async function waitForGrpcServer(child: ChildProcess, port: number): Promise<void> {
  const deadline = Date.now() + 20_000;
  let lastError: unknown;
  let startupError: Error | undefined;
  child.once("error", (error) => {
    startupError = error;
  });

  while (Date.now() < deadline) {
    if (startupError) throw startupError;
    if (child.exitCode !== null) {
      throw new Error(`gRPC test server exited before becoming ready (${child.exitCode})`);
    }

    const connected = await new Promise<boolean>((resolve) => {
      const socket = createConnection({ host: "127.0.0.1", port });
      const timeout = setTimeout(() => {
        socket.destroy();
        resolve(false);
      }, 500);
      socket.once("connect", () => {
        clearTimeout(timeout);
        socket.destroy();
        resolve(true);
      });
      socket.once("error", (error) => {
        clearTimeout(timeout);
        lastError = error;
        resolve(false);
      });
    });
    if (connected) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error("Timed out waiting for the gRPC test server", { cause: lastError });
}

async function stopChild(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;

  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 5000);
    child.once("close", () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

export async function startWebSocketTestServer(
  port = 3000,
  extraEnv: Partial<NodeJS.ProcessEnv> = {},
): Promise<ChildProcess> {
  const grpcPort = await getFreePort();
  const testEnv = {
    ...process.env,
    ...extraEnv,
    CHAT_GRPC_HOST: "127.0.0.1",
    CHAT_GRPC_PORT: String(grpcPort),
  };
  const grpcChild = fork(grpcServerPath, [], {
    env: testEnv,
    stdio: "inherit",
    execArgv: ["--import=tsx", "--import=extensionless/register"],
  });

  try {
    await waitForGrpcServer(grpcChild, grpcPort);
  } catch (error) {
    await stopChild(grpcChild);
    throw error;
  }

  const child = fork(serverPath, [], {
    env: { ...testEnv, HTTP_PORT: String(port) },
    stdio: "inherit",
    execArgv: ["--import=tsx", "--import=extensionless/register"],
  });

  const deadline = Date.now() + 20_000;
  let lastError: unknown;
  let startupError: Error | undefined;
  child.once("error", (error) => {
    startupError = error;
  });

  try {
    while (Date.now() < deadline) {
      if (startupError) throw startupError;
      if (child.exitCode !== null) {
        throw new Error(
          `Test server exited before becoming ready (${child.exitCode})`,
        );
      }

      try {
        const response = await fetch(`http://127.0.0.1:${port}/wsaccess`);
        if (response.status === 401) {
          grpcChildren.set(child, grpcChild);
          return child;
        }
        lastError = new Error(
          `Unexpected server readiness status: ${response.status}`,
        );
      } catch (error) {
        lastError = error;
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error("Timed out waiting for the WebSocket test server", { cause: lastError });
  } catch (error) {
    await stopChild(child);
    await stopChild(grpcChild);
    throw error;
  }
}

export async function stopWebSocketTestServer(
  child: ChildProcess | undefined,
): Promise<void> {
  if (!child) return;
  const grpcChild = grpcChildren.get(child);
  grpcChildren.delete(child);
  await stopChild(child);
  await stopChild(grpcChild);
}
