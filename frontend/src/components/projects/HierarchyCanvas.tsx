"use client";

import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  useReactFlow,
  type Connection,
  type Edge,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { toast } from "sonner";
import { SeatNode } from "@/components/projects/SeatNode";
import { SeatInspector } from "@/components/projects/SeatInspector";
import { useStore } from "@/store/useStore";
import {
  ROLE_PRESETS,
  layoutSeatTree,
  newClientId,
  seatsToFlow,
  type Seat,
  type SeatFlowNode,
  type SeatNodeData,
} from "@/lib/hierarchy";

const API = process.env.NEXT_PUBLIC_API_BASE_URL;
const nodeTypes = { seat: SeatNode };

function HierarchyCanvasInner({ projectId }: { projectId: string | number }) {
  const { members, fetchMembers } = useStore();
  const { screenToFlowPosition } = useReactFlow();
  const [nodes, setNodes, onNodesChange] = useNodesState<SeatFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [defaults, setDefaults] = useState<{ owner: string[]; manager: string[]; leaf: string[] }>({
    owner: [],
    manager: [],
    leaf: [],
  });
  const [saving, setSaving] = useState(false);
  const [inviting, setInviting] = useState(false);

  const load = useCallback(async () => {
    const [seatRes, catRes] = await Promise.all([
      fetch(`${API}/projects/${projectId}/seats`, { credentials: "include" }),
      fetch(`${API}/power-catalog`, { credentials: "include" }),
    ]);
    if (seatRes.ok) {
      const seats: Seat[] = await seatRes.json();
      const flow = seatsToFlow(seats);
      setNodes(flow.nodes);
      setEdges(flow.edges);
    }
    if (catRes.ok) {
      const data = await catRes.json();
      setCatalog(data.seat || []);
      setDefaults({
        owner: data.defaults?.owner || [],
        manager: data.defaults?.manager || [],
        leaf: data.defaults?.leaf || [],
      });
    }
  }, [projectId, setEdges, setNodes]);

  useEffect(() => {
    load();
    fetchMembers(true);
  }, [load, fetchMembers]);

  const relayout = useCallback(
    (nextNodes: SeatFlowNode[], nextEdges: Edge[]) => {
      setNodes(layoutSeatTree(nextNodes, nextEdges));
      setEdges(nextEdges);
    },
    [setEdges, setNodes],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const target = nodes.find((n) => n.id === connection.target);
      if (target?.data.isRoot) {
        toast.error("The owner root stays at the top of the tree");
        return;
      }
      if (connection.source === connection.target) return;
      const withoutOld = edges.filter((e) => e.target !== connection.target);
      const next = addEdge({ ...connection, id: `e-${connection.source}-${connection.target}` }, withoutOld);
      relayout(nodes, next);
    },
    [edges, nodes, relayout],
  );

  const addRole = useCallback(
    (label: string, preset: "owner" | "manager" | "leaf", parentId?: string, position?: { x: number; y: number }) => {
      const id = newClientId();
      const powers = defaults[preset] || [];
      const node: SeatFlowNode = {
        id,
        type: "seat",
        position: position || { x: 80, y: 80 },
        data: {
          label,
          email: "",
          powers,
          inviteStatus: "pending",
          isRoot: false,
        },
      };
      const nextNodes = [...nodes, node];
      const nextEdges = [...edges];
      const parent = parentId || nodes.find((n) => n.data.isRoot)?.id;
      if (parent) {
        nextEdges.push({ id: `e-${parent}-${id}`, source: parent, target: id });
      }
      setSelectedId(id);
      relayout(nextNodes, nextEdges);
    },
    [defaults, edges, nodes, relayout],
  );

  const onDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData("application/hierarchy-role");
      if (!raw) return;
      const payload = JSON.parse(raw) as { label: string; preset: "owner" | "manager" | "leaf" };
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const hit = nodes.find((n) => {
        return (
          position.x >= n.position.x &&
          position.x <= n.position.x + 260 &&
          position.y >= n.position.y &&
          position.y <= n.position.y + 118
        );
      });
      addRole(payload.label, payload.preset, hit?.id, position);
    },
    [addRole, nodes, screenToFlowPosition],
  );

  const selected = nodes.find((n) => n.id === selectedId) || null;

  const patchSelected = (patch: Partial<SeatNodeData>) => {
    if (!selected) return;
    setNodes((prev) =>
      prev.map((n) => (n.id === selected.id ? { ...n, data: { ...n.data, ...patch } } : n)),
    );
  };

  const duplicateSelected = () => {
    if (!selected) return;
    const id = newClientId();
    const parent = edges.find((e) => e.target === selected.id)?.source;
    const node: SeatFlowNode = {
      id,
      type: "seat",
      position: { x: selected.position.x + 40, y: selected.position.y + 40 },
      data: {
        ...selected.data,
        seatId: undefined,
        email: "",
        inviteStatus: "pending",
        isRoot: false,
      },
    };
    const nextNodes = [...nodes, node];
    const nextEdges = [...edges];
    if (parent) nextEdges.push({ id: `e-${parent}-${id}`, source: parent, target: id });
    setSelectedId(id);
    relayout(nextNodes, nextEdges);
  };

  const deleteSelected = () => {
    if (!selected || selected.data.isRoot) return;
    const parent = edges.find((e) => e.target === selected.id)?.source;
    const childIds = edges.filter((e) => e.source === selected.id).map((e) => e.target);
    const nextNodes = nodes.filter((n) => n.id !== selected.id);
    let nextEdges = edges.filter((e) => e.source !== selected.id && e.target !== selected.id);
    if (parent) {
      childIds.forEach((child) => {
        nextEdges.push({ id: `e-${parent}-${child}`, source: parent, target: child });
      });
    }
    setSelectedId(parent || nextNodes[0]?.id || null);
    relayout(nextNodes, nextEdges);
  };

  const saveTree = async () => {
    setSaving(true);
    try {
      const parentByChild = new Map(edges.map((e) => [e.target, e.source]));
      const res = await fetch(`${API}/projects/${projectId}/seats/tree`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          nodes: nodes.map((n) => ({
            id: n.data.seatId,
            clientId: n.id,
            parentClientId: parentByChild.get(n.id) || null,
            email: n.data.email || null,
            label: n.data.label,
            powers: n.data.powers,
          })),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.detail || "Could not save hierarchy");
        return;
      }
      toast.success("Hierarchy saved");
      await load();
    } finally {
      setSaving(false);
    }
  };

  const inviteAll = async () => {
    setInviting(true);
    try {
      const res = await fetch(`${API}/projects/${projectId}/seats/invite-all`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.detail || "Could not send invites");
        return;
      }
      const data = await res.json();
      toast.success(`Invites sent: ${data.invited}. Already notified: ${data.alreadyNotified}`);
      await load();
    } finally {
      setInviting(false);
    }
  };

  const applyClassic = async () => {
    const res = await fetch(`${API}/projects/${projectId}/seats/classic-template`, {
      method: "POST",
      credentials: "include",
    });
    if (res.ok) {
      toast.success("Classic template applied");
      await load();
    } else {
      toast.error("Could not apply template");
    }
  };

  const pendingCount = useMemo(
    () => nodes.filter((n) => n.data.email && (n.data.inviteStatus || "").toLowerCase() === "pending").length,
    [nodes],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold">Team hierarchy</h2>
          <p className="text-sm text-muted-foreground">Drag roles onto the canvas, click a node for powers, then save.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={applyClassic} className="neu-press rounded-xl px-3 py-2 text-xs font-semibold">
            Classic template
          </button>
          <button
            type="button"
            onClick={saveTree}
            disabled={saving}
            className="neu-raised rounded-xl px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            style={{ background: "var(--gradient-rust)" }}
          >
            {saving ? "Saving…" : "Save hierarchy"}
          </button>
          <button
            type="button"
            onClick={inviteAll}
            disabled={inviting}
            className="neu-press rounded-xl px-3 py-2 text-xs font-semibold"
          >
            {inviting ? "Sending…" : `Send invites${pendingCount ? ` (${pendingCount})` : ""}`}
          </button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[220px_minmax(0,1fr)_280px]">
        <aside className="neu-flat space-y-3 rounded-3xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Roles</p>
          {ROLE_PRESETS.map((role) => (
            <button
              key={role.key}
              type="button"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData("application/hierarchy-role", JSON.stringify({ label: role.label, preset: role.preset }));
                e.dataTransfer.effectAllowed = "move";
              }}
              onClick={() => addRole(role.label, role.preset)}
              className="neu-raised w-full cursor-grab rounded-2xl px-3 py-3 text-left text-sm font-semibold active:cursor-grabbing"
            >
              {role.label}
            </button>
          ))}
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Drag onto the board, or onto an existing node to nest it. Click Duplicate in the inspector for a second manager with the same powers.
          </p>
        </aside>

        <div
          className="hierarchy-canvas neu-inset min-h-[560px] overflow-hidden rounded-3xl"
          onDragOver={(e) => e.preventDefault()}
          onDrop={onDrop}
        >
          <ReactFlow<SeatFlowNode>
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            nodeTypes={nodeTypes}
            onNodeClick={(_, node) => setSelectedId(node.id)}
            onPaneClick={() => setSelectedId(null)}
            fitView
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={22} color="color-mix(in oklab, var(--muted-foreground) 18%, transparent)" />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable className="!bg-card" />
          </ReactFlow>
        </div>

        <aside className="neu-flat rounded-3xl p-4">
          {selected ? (
            <SeatInspector
              data={selected.data}
              catalog={catalog}
              defaults={defaults}
              members={members}
              onChange={patchSelected}
              onDuplicate={duplicateSelected}
              onDelete={deleteSelected}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Click a node to assign a person and tick powers. Nothing is live until you save.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

export function HierarchyCanvas({ projectId }: { projectId: string | number }) {
  return (
    <ReactFlowProvider>
      <HierarchyCanvasInner projectId={projectId} />
    </ReactFlowProvider>
  );
}
