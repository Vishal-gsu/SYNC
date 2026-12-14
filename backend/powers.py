"""Org-title and project-seat power catalog. Enforcement is data-driven, not job-title ifs."""
from __future__ import annotations

import json
from typing import Any, Dict, Iterable, List, Optional, Set

ORG_GLOBAL_POWERS = [
    "create_project",
    "view_all_projects",
    "manage_org_roles",
    "manage_system",
    "approve_help_requests",
    "approve_official_lists",
    "invite_to_any_project",
    "request_help",
    "direct_task_assignment",
]

SEAT_POWERS = [
    "see_own_tasks",
    "see_peer_tasks",
    "see_reports_tasks",
    "see_all_project_tasks",
    "assign_in_subtree",
    "assign_any_in_project",
    "create_task_in_subtree",
    "edit_hierarchy",
    "post_announcement",
    "view_progress",
    "bypass_task_dependencies",
    "request_help",
    "approve_requests",
]

LOCKED_ORG_ROLE = "Admin"

DEFAULT_OWNER_POWERS = list(SEAT_POWERS)
DEFAULT_MANAGER_POWERS = [
    "see_own_tasks",
    "see_peer_tasks",
    "see_reports_tasks",
    "assign_in_subtree",
    "create_task_in_subtree",
    "post_announcement",
    "view_progress",
    "request_help",
    "approve_requests",
]
DEFAULT_LEAF_POWERS = [
    "see_own_tasks",
    "see_peer_tasks",
    "view_progress",
    "request_help",
]

SEED_ORG_ROLES = [
    {
        "name": "Super Admin",
        "locked": True,
        "global_powers": [
            "create_project",
            "view_all_projects",
            "manage_org_roles",
            "manage_system",
            "approve_help_requests",
            "approve_official_lists",
            "invite_to_any_project",
            "request_help",
            "direct_task_assignment",
        ],
    },
    {
        "name": "Admin",
        "locked": True,
        "global_powers": [
            "create_project",
            "view_all_projects",
            "manage_system",
            "approve_help_requests",
            "approve_official_lists",
            "invite_to_any_project",
            "request_help",
            "direct_task_assignment",
        ],
    },
    {
        "name": "COO",
        "locked": False,
        "global_powers": ["create_project", "view_all_projects", "approve_official_lists", "direct_task_assignment"],
    },
    {
        "name": "HR",
        "locked": False,
        "global_powers": ["create_project", "approve_help_requests", "invite_to_any_project", "request_help", "direct_task_assignment"],
    },
    {
        "name": "Standard",
        "locked": False,
        "global_powers": ["create_project", "request_help"],
    },
]


def parse_powers(raw: Any) -> List[str]:
    if raw is None:
        return []
    if isinstance(raw, list):
        values = raw
    elif isinstance(raw, str):
        raw = raw.strip()
        if not raw:
            return []
        try:
            values = json.loads(raw)
        except json.JSONDecodeError:
            values = [p.strip() for p in raw.split(",") if p.strip()]
    else:
        return []
    out: List[str] = []
    seen = set()
    for item in values:
        key = str(item).strip()
        if key and key not in seen:
            seen.add(key)
            out.append(key)
    return out


def dump_powers(powers: Iterable[str]) -> str:
    return json.dumps(parse_powers(list(powers)))


def _norm(email: Optional[str]) -> str:
    return (email or "").strip().lower()


def org_role_powers(role) -> Set[str]:
    if not role:
        return set()
    return set(parse_powers(getattr(role, "global_powers", None)))


def seat_power_set(seat) -> Set[str]:
    return set(parse_powers(getattr(seat, "powers", None)))


def user_has_global_power(powers: Set[str], power: str) -> bool:
    return power in powers


def index_seats(seats: List[Any]) -> Dict[int, Any]:
    return {int(s.id): s for s in seats if getattr(s, "id", None) is not None}


def children_map(seats: List[Any]) -> Dict[Optional[int], List[Any]]:
    grouped: Dict[Optional[int], List[Any]] = {}
    for seat in seats:
        parent = getattr(seat, "parent_id", None)
        grouped.setdefault(parent, []).append(seat)
    return grouped


def descendant_seat_ids(seats: List[Any], root_id: int) -> Set[int]:
    by_parent = children_map(seats)
    found: Set[int] = set()
    stack = list(by_parent.get(root_id, []))
    while stack:
        node = stack.pop()
        nid = int(node.id)
        if nid in found:
            continue
        found.add(nid)
        stack.extend(by_parent.get(nid, []))
    return found


def descendant_emails(seats: List[Any], root_id: int) -> Set[str]:
    by_id = index_seats(seats)
    emails: Set[str] = set()
    for sid in descendant_seat_ids(seats, root_id):
        email = _norm(getattr(by_id.get(sid), "email", None))
        if email:
            emails.add(email)
    return emails


def seats_for_email(seats: List[Any], email: str) -> List[Any]:
    target = _norm(email)
    return [
        s for s in seats
        if _norm(getattr(s, "email", None)) == target
        and (getattr(s, "invite_status", None) or "accepted") == "accepted"
    ]


def peer_emails(seats: List[Any], email: str) -> Set[str]:
    target = _norm(email)
    mine = seats_for_email(seats, target)
    parent_ids = {getattr(s, "parent_id", None) for s in mine}
    emails: Set[str] = set()
    for seat in seats:
        if getattr(seat, "parent_id", None) in parent_ids:
            other = _norm(getattr(seat, "email", None))
            if other and other != target and (getattr(seat, "invite_status", None) or "accepted") == "accepted":
                emails.add(other)
    return emails


def reports_emails(seats: List[Any], email: str) -> Set[str]:
    emails: Set[str] = set()
    for seat in seats_for_email(seats, email):
        emails |= descendant_emails(seats, int(seat.id))
    emails.discard(_norm(email))
    return emails


def union_seat_powers(seats: List[Any], email: str) -> Set[str]:
    powers: Set[str] = set()
    for seat in seats_for_email(seats, email):
        powers |= seat_power_set(seat)
    return powers


def is_accepted_member(seats: List[Any], email: str) -> bool:
    return bool(seats_for_email(seats, email))
