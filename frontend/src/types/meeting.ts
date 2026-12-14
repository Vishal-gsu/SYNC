export interface MeetingItem {
  id: number | string;
  title: string;
  date?: string;
  time?: string;
  type?: "Online" | "In-Person";
  status: "Confirmed" | "Pending" | "Past" | "Cancelled" | "Declined" | "Scheduled" | "Pending VIP Approval";
  attendees?: string[];
  description?: string;
  joinUrl?: string;
  location?: string;
  [key: string]: any;
}
