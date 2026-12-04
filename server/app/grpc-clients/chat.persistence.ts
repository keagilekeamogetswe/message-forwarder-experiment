import grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ObjectId } from "mongodb";

const directory = path.dirname(fileURLToPath(import.meta.url));
const protoPath = process.env.CHAT_PERSISTENCE_PROTO_PATH ??
  path.resolve(directory, "../proto/chat.persistence.proto");
const definition = protoLoader.loadSync(protoPath, {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});
const loaded = grpc.loadPackageDefinition(definition) as any;
const Service = loaded.chat?.persistence?.ChatPersistence;
if (!Service) throw new Error("Failed to load chat.persistence.ChatPersistence from proto schema");

const host = process.env.CHAT_GRPC_HOST ?? "127.0.0.1";
const port = process.env.CHAT_GRPC_PORT ?? "50052";
const client = new Service(`${host}:${port}`, grpc.credentials.createInsecure());

function serialize(value: unknown): string {
  const normalize = (item: any): any => {
    if (item instanceof ObjectId) return { $chat_object_id: item.toHexString() };
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === "object" && !(item instanceof Date)) {
      return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, normalize(value)]));
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}

function deserialize<T>(value: string): T {
  return JSON.parse(value, (_key, item) => {
    if (item && typeof item === "object" && typeof item.$chat_object_id === "string") {
      return new ObjectId(item.$chat_object_id);
    }
    return item;
  }) as T;
}

export const ChatPersistenceClient = {
  async execute<T>(operation: string, payload: unknown = {}, options: { timeoutMs?: number } = {}): Promise<T> {
    const deadline = new Date(Date.now() + (options.timeoutMs || 5000));
    return new Promise<T>((resolve, reject) => {
      client.Execute({ operation, payload_json: serialize(payload) }, { deadline }, (error: any, response: any) => {
        if (error) {
          const enriched = new Error(`gRPC ${operation} failed [Code ${error.code}]: ${error.details || error.message}`);
          Object.assign(enriched, { code: error.code, details: error.details });
          reject(enriched);
          return;
        }
        try {
          resolve(deserialize<T>(response.payload_json));
        } catch (parseError) {
          reject(parseError);
        }
      });
    });
  },
  close() { client.close(); },
};
