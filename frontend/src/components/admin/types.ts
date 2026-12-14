export interface AdminStats {
  total_users: number;
  total_meetings: number;
  pending_approvals: number;
  total_tasks: number;
  completed_tasks: number;
  system_health: string;
}

export interface AdminUnifiedTask {
  id: number | string;
  source_table: "project_tasks" | "attendee_tasks" | string;
  title: string;
  description: string;
  status: string;
  priority: string;
  assignee_email: string;
  assignees?: string[];
  start_date?: string;
  due_date?: string;
  project_id?: number | string | null;
  meeting_id?: number | string | null;
  weight?: number;
}

export interface AdminMeetingAttendee {
  email: string;
  is_vip: boolean;
  task_description?: string;
  status?: string;
}

export interface AdminMeeting {
  id: number;
  title: string;
  start_time: string | null;
  end_time: string | null;
  location: string;
  status: string;
  organizer_email: string;
  is_project?: boolean;
  project_id?: number | null;
  remark?: string | null;
  has_vip: boolean;
  attendees: AdminMeetingAttendee[];
}

export interface AdminUser {
  email: string;
  name: string;
  photo_url?: string | null;
  role: string;
  orgRoleId?: number | null;
  orgRole?: string;
  globalPowers?: string[];
  created_at?: string;
  last_login?: string;
}

export interface AdminUserOverviewTask {
  id: number | string;
  title: string;
  description: string;
  status: string;
  priority: string;
  assignor_email: string;
  assignee_email: string;
  assignees: string[];
  start_date?: string;
  due_date?: string;
  project_id?: number | null;
  meeting_id?: number | null;
  source_type?: string;
}

export interface AdminUserOverviewMeeting {
  id: number;
  title: string;
  start_time: string | null;
  end_time: string | null;
  status: string;
  location: string;
  organizer_email: string;
  attendees: string[];
  is_project?: boolean;
}

export interface AdminUserOverviewIssue {
  id: number;
  title: string;
  status: string;
  creator_email?: string;
  assigned_to?: string | null;
  created_at?: string;
  task_id?: number | null;
}

export interface AdminUserOverview {
  user: AdminUser;
  summary: {
    tasks_assigned: number;
    tasks_delegated: number;
    meetings_organized: number;
    meetings_attended: number;
    issues: number;
  };
  tasks_assigned: AdminUserOverviewTask[];
  tasks_delegated: AdminUserOverviewTask[];
  meetings_organized: AdminUserOverviewMeeting[];
  meetings_attended: AdminUserOverviewMeeting[];
  issues: AdminUserOverviewIssue[];
}

export type AdminTab = "overview" | "tasks" | "meetings" | "projects" | "users" | "titles" | "issues" | "actions" | "broadcast" | "pipeline_access" | "security";
