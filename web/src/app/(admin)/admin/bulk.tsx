"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { confirmAlert, notify } from "@/lib/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TableCell, TableHead } from "@/components/ui/table";
import { api } from "@/lib/api-client";

export type BulkResult = { done: number; skipped: { id: string; error: string }[] };

export function bulkChoices(canEdit: boolean, canDelete: boolean) {
  const actions: { value: string; label: string }[] = [];
  if (canDelete) actions.push({ value: "delete", label: "Delete" });
  if (canEdit) actions.push({ value: "enable", label: "Enable" }, { value: "disable", label: "Disable" });
  return actions;
}

export function bulkMessage(done: number, skipped: { id: string; error: string }[]) {
  const head = `${done} updated.`;
  if (skipped.length === 0) return head;
  const lines = skipped.slice(0, 4).map((item) => `${item.id}: ${item.error}`).join(" ");
  const more = skipped.length > 4 ? ` ${skipped.length - 4} more.` : "";
  return `${head} ${skipped.length} skipped. ${lines}${more}`;
}

export function usePageSelection(ids: string[]) {
  const joined = ids.join("\n");
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => {
    const live = new Set(joined ? joined.split("\n") : []);
    setSelected((current) => current.filter((id) => live.has(id)));
  }, [joined]);
  const all = ids.length > 0 && ids.every((id) => selected.includes(id));
  function toggleAll(on: boolean) {
    setSelected(on ? [...ids] : []);
  }
  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }
  return { selected, setSelected, all, toggleAll, toggle };
}

export function HeadCheck({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <TableHead className="w-10">
      <Checkbox checked={checked} aria-label="Select page" onCheckedChange={(value) => onChange(value === true)} />
    </TableHead>
  );
}

export function RowCheck({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return (
    <TableCell className="w-10">
      <Checkbox checked={checked} aria-label={label} onCheckedChange={() => onToggle()} />
    </TableCell>
  );
}

export function BulkSelect({
  path,
  noun,
  ids,
  actions,
  onFinished,
}: {
  path: string;
  noun: string;
  ids: string[];
  actions: { value: string; label: string }[];
  onFinished: (result: BulkResult) => void;
}) {
  const [action, setAction] = useState("none");
  const [busy, setBusy] = useState(false);
  const chosen = actions.find((item) => item.value === action);
  useEffect(() => {
    if (action !== "none" && !actions.some((item) => item.value === action)) setAction("none");
  }, [action, actions]);
  if (actions.length === 0 || ids.length === 0) return null;

  async function run() {
    if (!chosen || ids.length === 0) return;
    const yes = await confirmAlert(`${chosen.label} ${ids.length} ${noun}`, "Rows that cannot change stay in the list, with a reason.", chosen.label);
    if (!yes) return;
    setBusy(true);
    try {
      const result = await api<BulkResult>(path, { method: "POST", body: JSON.stringify({ action, ids }) });
      setAction("none");
      onFinished(result);
    } catch (caught) {
      void notify(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Label className="grid min-w-40 gap-1.5">
          Bulk action
          <Select value={action} onValueChange={(value) => setAction(value ?? "none")}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Choose</SelectItem>
              {actions.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Label>
        <Button type="button" disabled={busy || action === "none" || ids.length === 0} onClick={() => void run()}>
          Apply
        </Button>
        <span className="pb-2 text-sm text-muted-foreground">{ids.length} selected</span>
      </div>
    </>
  );
}
