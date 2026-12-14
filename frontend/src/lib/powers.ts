export const SEAT_POWER_LABELS: Record<string, string> = {
  see_own_tasks: "See own tasks",
  see_peer_tasks: "See peer tasks",
  see_reports_tasks: "See reports' tasks",
  see_all_project_tasks: "See all project tasks",
  assign_in_subtree: "Assign in subtree",
  assign_any_in_project: "Assign anyone in project",
  create_task_in_subtree: "Create tasks in subtree",
  edit_hierarchy: "Edit hierarchy",
  post_announcement: "Post announcements",
  view_progress: "View progress",
  bypass_task_dependencies: "Bypass dependencies",
  request_help: "Request help",
  approve_requests: "Approve requests",
};

export const ORG_POWER_LABELS: Record<string, string> = {
  create_project: "Create projects",
  view_all_projects: "View all projects",
  manage_org_roles: "Manage org titles",
  approve_help_requests: "Approve help requests",
  approve_official_lists: "Approve official lists",
  invite_to_any_project: "Invite to any project",
  request_help: "Request help",
};

export function hasPower(list: string[] | undefined | null, power: string): boolean {
  return (list || []).includes(power);
}
