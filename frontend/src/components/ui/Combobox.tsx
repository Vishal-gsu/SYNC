"use client";

import React, { useState, useRef, useEffect } from "react";
import { Search, ChevronDown, Check } from "lucide-react";

export interface ComboboxOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
}

interface ComboboxProps {
  options: ComboboxOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  icon?: React.ReactNode;
}

export function Combobox({ options, value, onChange, placeholder = "Select...", className = "", icon }: ComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find(o => o.value === value);
  const filteredOptions = options.filter(o => o.label.toLowerCase().includes(searchTerm.toLowerCase()));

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
    : (selectedOption ? selectedOption.label : "");

  return (
    <div className={`relative ${className}`} ref={containerRef}>
      <div 
        className="relative flex items-center w-full neu-inset rounded-2xl bg-background/50 transition-all focus-within:ring-2 focus-within:ring-primary/20 hover:shadow-inner"
        onClick={() => setIsOpen(true)}
      >
        {icon && <span className="absolute left-4 text-muted-foreground">{icon}</span>}
        <input
          type="text"
          value={displayValue}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder={placeholder}
          className={`w-full bg-transparent px-4 py-2.5 text-sm focus:outline-none ${icon ? "pl-10" : ""} ${selectedOption && !isOpen ? "font-semibold text-foreground" : "text-foreground"}`}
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
        <div className="absolute z-50 mt-2 w-full min-w-[200px] overflow-hidden rounded-2xl neu-raised bg-background p-2 animate-in fade-in zoom-in-95 duration-200 shadow-xl border border-border/40">
          <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
            {filteredOptions.length === 0 ? (
              <p className="px-3 py-2 text-sm text-muted-foreground text-center italic">No results.</p>
            ) : (
              filteredOptions.map(option => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    onChange(option.value);
                    setIsOpen(false);
                    setSearchTerm("");
                  }}
                  className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-sm transition-colors ${
                    value === option.value ? "bg-primary/10 font-bold text-primary" : "hover:bg-secondary"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {option.icon && <span>{option.icon}</span>}
                    <span>{option.label}</span>
                  </div>
                  {value === option.value && <Check size={14} />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
