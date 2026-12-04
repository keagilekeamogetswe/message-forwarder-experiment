export interface MessageEventsPartition {
  sent_items: { client_id?: string; message_uuid: string }[];
  delivered_items: { recipient_id: string; message_uuid: string; client_id?: string }[];
  read_items: { recipient_id: string; message_uuid: string }[];
}
