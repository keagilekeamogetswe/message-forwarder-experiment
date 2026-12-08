export type RoomInviteRole = "member" | "agent";

export type RoomSummary = {
  room_id: string;
  name: string;
  handle: string;
  greeting_template?: string;
  role: "owner" | RoomInviteRole;
};

export type RoomInvitation = {
  invite_id: string;
  room_id: string;
  name: string;
  display_name: string;
  role: RoomInviteRole;
};

export type RoomStudio = {
  rooms: RoomSummary[];
  invites: RoomInvitation[];
};
