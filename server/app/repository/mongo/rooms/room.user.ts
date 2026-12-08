import Database from "@/db";
import { MongoServerError, ObjectId } from "mongodb";
import type { RoomInviteRole } from "@/model/room.studio";

type RoomInvite = {
  _id?: ObjectId;
  room_id: string;
  user_id: string;
  active: boolean;
  display_name?: string;
  role?: RoomInviteRole;
  invited_at: Date;
  accepted_at?: Date;
  cancelled_at?: Date;
};

const collectionName = "room_invites";
let inviteIndex: Promise<string> | undefined;

async function invites() {
  const collection =
    await Database.getMongoCollection<RoomInvite>(collectionName);
  inviteIndex ??= collection
    .createIndex(
      { room_id: 1, user_id: 1 },
      { unique: true, partialFilterExpression: { active: true } },
    )
    .catch((error) => {
      inviteIndex = undefined;
      throw error;
    });
  await inviteIndex;
  return collection;
}

export const RoomUsers = {
  async listForUser(user_id: string) {
    return (await invites()).find({ user_id, active: true }).toArray();
  },

  async getInvite(invite_id: ObjectId, user_id: string) {
    return (await invites()).findOne({ _id: invite_id, user_id, active: true });
  },

  async participantIds(room_id: string): Promise<string[]> {
    const members = await (await invites()).find(
      { room_id, active: true, accepted_at: { $exists: true } },
      { projection: { user_id: 1 } },
    ).toArray();
    return members.map(({ user_id }) => user_id);
  },

  inviteParticipant: {
    async byUserId(room_id: string, user_id: string, display_name: string, role: RoomInviteRole = "member"): Promise<ObjectId | null> {
      const name = display_name.trim();
      if (!name) throw new Error("A display name is required");
      const collection = await invites();
      const filter = { room_id, user_id, active: true };
      let invite;
      try {
        invite = await collection.findOneAndUpdate(
          filter,
          { $setOnInsert: { invited_at: new Date(), display_name: name, role } },
          { upsert: true, returnDocument: "after" },
        );
      } catch (error) {
        if (!(error instanceof MongoServerError) || error.code !== 11000)
          throw error;
        invite = await collection.findOne(filter);
      }
      if (invite && !invite.display_name) {
        await collection.updateOne(
          { _id: invite._id, active: true, display_name: { $exists: false } },
          { $set: { display_name: name } },
        );
      }
      return invite && !invite.accepted_at && (invite.role ?? "member") === role ? invite._id : null;
    },
  },

  async cancelInvite(invite_id: ObjectId): Promise<boolean> {
    const collection = await invites();
    const result = await collection.updateOne(
      { _id: invite_id, active: true, accepted_at: { $exists: false } },
      { $set: { active: false, cancelled_at: new Date() } },
    );
    return result.modifiedCount > 0;
  },

  async getInviteInfo(room_id: string) {
    const collection = await invites();
    return collection
      .find({ room_id, active: true, accepted_at: { $exists: false } })
      .sort({ _id: 1 })
      .toArray();
  },

  AcceptInvite: {
    async withUserID(invite_id: ObjectId, user_id: string): Promise<boolean> {
      const collection = await invites();
      const invite = await collection.findOneAndUpdate(
        { _id: invite_id, user_id, active: true },
        [{ $set: { accepted_at: { $ifNull: ["$accepted_at", "$$NOW"] } } }],
        { returnDocument: "after" },
      );
      return invite !== null;
    },
  },

  async isParticipant(room_id: string, user_id: string): Promise<boolean> {
    return (await this.getParticipant(room_id, user_id)) !== null;
  },

  async getParticipant(room_id: string, user_id: string) {
    return (await invites()).findOne(
      { room_id, user_id, active: true, accepted_at: { $exists: true } },
      { projection: { display_name: 1, role: 1 } },
    );
  },

  async getParticipantDisplayName(room_id: string, user_id: string): Promise<string | null> {
    const participant = await this.getParticipant(room_id, user_id);
    return participant?.display_name ?? null;
  },
};
