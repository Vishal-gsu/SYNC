"use client";

import { useEffect, useState } from "react";
import { Combobox } from "@/components/ui/Combobox";

type SyncUser = { email: string; name: string };
type Group = { id: number; name: string; member_emails: string[] };

export function SyncPersonPicker({
  value,
  onChange,
  placeholder = "Choose a person",
  groups = [],
  allowEmpty = false,
  emptyLabel = "Unassigned",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  groups?: Group[];
  allowEmpty?: boolean;
  emptyLabel?: string;
}) {
  const [people, setPeople] = useState<SyncUser[]>([]);

  useEffect(() => {
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    fetch(`${baseUrl}/sync-users`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => setPeople(Array.isArray(data) ? data : []))
      .catch(() => setPeople([]));
  }, []);

  const options = [
    ...(allowEmpty ? [{ value: "", label: emptyLabel }] : []),
    ...groups.map((group) => ({
      value: `group:${group.id}`,
      label: `Group: ${group.name} (${group.member_emails.length})`,
    })),
    ...people.map((person) => ({
      value: person.email,
      label: person.name && person.name !== person.email ? `${person.name} (${person.email})` : person.email,
    })),
  ];

  return <Combobox options={options} value={value} onChange={onChange} placeholder={placeholder} />;
}
