export type RoomSummary = {
  room_id: string;
  name: string;
  role: "owner" | "member";
};

export type RoomInvitation = {
  invite_id: string;
  room_id: string;
  name: string;
  display_name: string;
};

export type RoomStudio = {
  rooms: RoomSummary[];
  invites: RoomInvitation[];
};
