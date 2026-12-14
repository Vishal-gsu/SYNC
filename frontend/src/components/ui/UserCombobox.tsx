"use client";

import React, { useState, useRef, useEffect } from "react";
import { User } from "@/data/tasks";
import { Search, ChevronDown, Check } from "lucide-react";

interface UserComboboxProps {
  users: User[];
  value: string | null;
  onChange: (userId: string) => void;
  placeholder?: string;
  className?: string;
}

export function UserCombobox({ users, value, onChange, placeholder = "Select user...", className = "" }: UserComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedUser = users.find(u => u.id === value);
  const filteredUsers = users.filter(u => u.name.toLowerCase().includes(searchTerm.toLowerCase()));

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setSearchTerm("");
    }
  }, [isOpen]);

  const displayValue = isOpen 
    ? searchTerm 
    : (selectedUser ? selectedUser.name : "");

  return (
    <div className={`relative ${className}`} ref={containerRef}>
      <div 
        className="relative flex items-center w-full neu-inset rounded-2xl bg-background/50 transition-all focus-within:ring-2 focus-within:ring-primary/20 hover:shadow-inner"
        onClick={() => setIsOpen(true)}
      >
        <input
          type="text"
          value={displayValue}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder={placeholder}
          className={`w-full bg-transparent px-4 py-2.5 text-sm focus:outline-none ${selectedUser && !isOpen ? "font-semibold text-foreground" : "text-foreground"}`}
        />
        <button 
          type="button" 
          onClick={(e) => {
            e.stopPropagation();
            setIsOpen(!isOpen);
          }}
          className="absolute right-3 p-1 rounded-full hover:bg-secondary text-muted-foreground"
        >
          <ChevronDown size={16} className={`transition-transform ${isOpen ? "rotate-180" : ""}`} />
        </button>
      </div>

      {isOpen && (
        <div className="absolute z-50 mt-2 w-full overflow-hidden rounded-2xl neu-raised bg-background p-2 animate-in fade-in zoom-in-95 duration-200 shadow-xl border border-border/40">
          <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
            {filteredUsers.length === 0 ? (
              <p className="px-3 py-2 text-sm text-muted-foreground text-center italic">No users found.</p>
            ) : (
              filteredUsers.map(user => (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => {
                    onChange(user.id);
                    setIsOpen(false);
                    setSearchTerm("");
                  }}
                  className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-sm transition-colors ${
                    value === user.id ? "bg-primary/10 font-bold text-primary" : "hover:bg-secondary"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="grid h-6 w-6 place-items-center rounded-full bg-primary/20 text-[10px] font-bold text-primary">
                      {user.initials}
                    </span>
                    <span>{user.name}</span>
                  </div>
                  {value === user.id && <Check size={14} />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
