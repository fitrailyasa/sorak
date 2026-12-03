"use client";

import { useEffect, useState } from "react";

import { api, denyRole, recoverAuth, safeNext } from "@/lib/api-client";
import { textLen } from "@/lib/checks";
import type { IdentityMethod, PersonView } from "@/lib/types";

export default function IdentityPage() {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [next, setNext] = useState("/events");

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("next");
    if (value) setNext(safeNext(value));
    api<{ person: PersonView | null; permissions?: { key: string }[] }>("/api/me")
      .then((body) => {
        if (!body.person) {
          window.location.href = `/login?next=${encodeURIComponent(safeNext(value || "/identity"))}`;
          return;
        }
        if (!body.permissions?.some((item) => item.key === "tickets.buy")) {
          window.location.replace("/");
          return;
        }
        if (body.person.displayName) setName(body.person.displayName);
      })
      .catch(() => undefined);
  }, []);

  async function save(method: IdentityMethod) {
    setError("");
    try {
      await api("/api/identity", { method: "POST", body: JSON.stringify({ displayName: name, method }) });
      window.location.href = next;
    } catch (caught) {
      if (recoverAuth(caught, next) || denyRole(caught)) return;
      setError(caught instanceof Error ? caught.message : "Failed.");
    }
  }

  return (
    <div className="stack">
      <h1>Identity check</h1>
      <p>This is the name staff read at the door. The check below is a stand-in and does not store a face.</p>
      <label>
        Door name
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
      </label>
      <div className="row">
        <button type="button" onClick={() => void save("face")} disabled={!textLen(name, 2, 80)}>
          Face check
        </button>
        <button type="button" onClick={() => void save("linked-account")} disabled={!textLen(name, 2, 80)}>
          Linked account
        </button>
      </div>
      {error ? <p className="banner">{error}</p> : null}
    </div>
  );
}
