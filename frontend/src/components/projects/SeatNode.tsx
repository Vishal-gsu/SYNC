"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { SeatFlowNode } from "@/lib/hierarchy";

export function SeatNode({ data, selected }: NodeProps<SeatFlowNode>) {
  const filled = Boolean(data.email);
  const status = (data.inviteStatus || "pending").toLowerCase();
  return (
    <div
      className={`seat-flow-node w-[260px] rounded-2xl px-4 py-3 ${
        selected ? "seat-flow-node-selected" : ""
      }`}
    >
      <Handle type="target" position={Position.Top} className="seat-handle" isConnectable={!data.isRoot} />
      <p className="font-display text-sm font-bold leading-tight truncate">{data.label || "Seat"}</p>
      <p className="mt-1 truncate text-xs text-muted-foreground">
        {filled ? data.email : "Unassigned"}
      </p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
            status === "accepted" ? "bg-primary/15 text-primary" : "neu-inset text-muted-foreground"
          }`}
        >
          {status}
        </span>
        <span className="text-[10px] font-semibold text-muted-foreground">
          {data.powers?.length || 0} powers
        </span>
      </div>
      <Handle type="source" position={Position.Bottom} className="seat-handle" />
    </div>
  );
}
