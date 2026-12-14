import dagre from "@dagrejs/dagre";
import type { Edge, Node } from "@xyflow/react";

export type Seat = {
  id: number;
  parentId: number | null;
  email: string | null;
  label: string;
  powers: string[];
  inviteStatus: string;
};

export type SeatNodeData = {
  seatId?: number;
  label: string;
  email: string;
  powers: string[];
  inviteStatus: string;
  isRoot?: boolean;
};

export type SeatFlowNode = Node<SeatNodeData, "seat">;

export const SEAT_NODE_WIDTH = 260;
export const SEAT_NODE_HEIGHT = 118;

export const ROLE_PRESETS = [
  { key: "po", label: "Project Owner", preset: "owner" as const },
  { key: "pm", label: "Project Manager", preset: "manager" as const },
  { key: "mgr", label: "Manager", preset: "manager" as const },
  { key: "tm", label: "Team Member", preset: "leaf" as const },
  { key: "custom", label: "Custom role", preset: "leaf" as const },
];

export function newClientId(prefix = "seat"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function layoutSeatTree(nodes: SeatFlowNode[], edges: Edge[]): SeatFlowNode[] {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "TB", nodesep: 48, ranksep: 92, marginx: 20, marginy: 20 });
  nodes.forEach((n) => g.setNode(n.id, { width: SEAT_NODE_WIDTH, height: SEAT_NODE_HEIGHT }));
  edges.forEach((e) => g.setEdge(e.source, e.target));
  dagre.layout(g);
  return nodes.map((n) => {
    const pos = g.node(n.id);
    return {
      ...n,
      position: {
        x: (pos?.x || 0) - SEAT_NODE_WIDTH / 2,
        y: (pos?.y || 0) - SEAT_NODE_HEIGHT / 2,
      },
    };
  });
}

export function seatsToFlow(seats: Seat[]): { nodes: SeatFlowNode[]; edges: Edge[] } {
  const nodes: SeatFlowNode[] = seats.map((s) => ({
    id: String(s.id),
    type: "seat",
    position: { x: 0, y: 0 },
    data: {
      seatId: s.id,
      label: s.label || "Seat",
      email: s.email || "",
      powers: s.powers || [],
      inviteStatus: s.inviteStatus || "pending",
      isRoot: s.parentId == null,
    },
  }));
  const edges: Edge[] = seats
    .filter((s) => s.parentId != null)
    .map((s) => ({
      id: `e-${s.parentId}-${s.id}`,
      source: String(s.parentId),
      target: String(s.id),
    }));
  return { nodes: layoutSeatTree(nodes, edges), edges };
}
