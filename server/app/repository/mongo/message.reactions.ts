import Database from "@/db";
import type { MessageReactionType } from "@/model/message.reaction";

interface MessageReactionRecord {
  message_uuid: string;
  user_id: string;
  reaction: MessageReactionType;
  created_at: number;
}

interface PrimaryMessageReactionTarget {
  message_uuid: string;
  sender_id: string;
  recipient_id: string;
  created_at: number;
}

const COLLECTION_NAME = "message_reactions";
const TARGETS_COLLECTION_NAME = "message_reaction_targets";
let indexPromise: Promise<void> | undefined;
let targetIndexPromise: Promise<void> | undefined;

async function getCollection() {
  const collection = await Database.getMongoCollection<MessageReactionRecord>(COLLECTION_NAME);
  indexPromise ??= collection.createIndex(
    { message_uuid: 1, user_id: 1, reaction: 1 },
    { unique: true, name: "message_user_reaction_unique" },
  ).then(() => undefined).catch((error) => {
    indexPromise = undefined;
    throw error;
  });
  await indexPromise;
  return collection;
}

async function getTargetsCollection() {
  const collection = await Database.getMongoCollection<PrimaryMessageReactionTarget>(TARGETS_COLLECTION_NAME);
  targetIndexPromise ??= collection.createIndex(
    { message_uuid: 1 },
    { unique: true, name: "message_reaction_target_message_unique" },
  ).then(() => undefined).catch((error) => {
    targetIndexPromise = undefined;
    throw error;
  });
  await targetIndexPromise;
  return collection;
}

export const MessageReactionsRepository = {
  async registerPrimaryTarget(message_uuid: string, sender_id: string, recipient_id: string): Promise<void> {
    const collection = await getTargetsCollection();
    await collection.updateOne(
      { message_uuid },
      { $setOnInsert: { message_uuid, sender_id, recipient_id, created_at: Date.now() } },
      { upsert: true },
    );
  },

  async getPrimaryTarget(message_uuid: string): Promise<PrimaryMessageReactionTarget | null> {
    const collection = await getTargetsCollection();
    return collection.findOne({ message_uuid });
  },

  async set(
    message_uuid: string,
    user_id: string,
    reaction: MessageReactionType,
    active: boolean,
  ): Promise<number> {
    const collection = await getCollection();
    const filter = { message_uuid, user_id, reaction };

    if (active) {
      try {
        await collection.updateOne(
          filter,
          { $setOnInsert: { ...filter, created_at: Date.now() } },
          { upsert: true },
        );
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) {
          throw error;
        }
      }
    } else {
      await collection.deleteOne(filter);
    }

    return collection.countDocuments({ message_uuid, reaction });
  },
};
