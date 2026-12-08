"use client";

import { useMemo, useState } from "react";

import { CoverField } from "@/components/event-poster";
import { RequiredLabel } from "@/components/required-mark";
import { inRange, textLen } from "@/lib/checks";
import { idr, maxResale, toLocalInput } from "@/lib/format";
import type { ClassInput, EventInput, TicketClass } from "@/lib/types";

const emptyClass = (): ClassInput => ({
  name: "Regular",
  quantity: 10,
  facePrice: 500000,
  perPersonLimit: 4,
  resaleAllowed: true,
  capPercent: 110,
});

type ClassDraft = ClassInput & { id?: string };
type EventDraft = Omit<EventInput, "classes"> & { classes: ClassDraft[] };

export function EventForm({
  eventId,
  initial,
  published,
  onSubmit,
}: {
  eventId?: string;
  initial?: EventDraft;
  published?: boolean;
  onSubmit: (body: EventDraft, publish: boolean, image: File | null) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? "Sample event");
  const [description, setDescription] = useState(initial?.description ?? "A draft for a trial.");
  const [venue, setVenue] = useState(initial?.venue ?? "Hall");
  const [start, setStart] = useState(initial?.start ?? "");
  const [end, setEnd] = useState(initial?.end ?? "");
  const [doorTime, setDoorTime] = useState(initial?.doorTime ?? "");
  const [artwork, setArtwork] = useState(initial?.artwork ?? "");
  const [image, setImage] = useState<File | null>(null);
  const [saleOpen, setSaleOpen] = useState(initial?.saleOpen ?? "");
  const [saleClose, setSaleClose] = useState(initial?.saleClose ?? "");
  const [classes, setClasses] = useState<(ClassInput & { id?: string })[]>(initial?.classes?.length ? initial.classes : [emptyClass()]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const classOk = classes.length >= 1 && classes.length <= 8 && classes.every((item) => textLen(item.name, 1, 80) && inRange(item.quantity, 1, 5000) && inRange(item.facePrice, 1, 100_000_000) && inRange(item.perPersonLimit, 1, 20) && (!item.resaleAllowed || inRange(item.capPercent ?? 0, 100, 1000)));
  const ready = textLen(name, 1, 120) && textLen(venue, 1, 160) && description.trim().length <= 2000 && artwork.trim().length <= 200 && classOk;

  const defaults = useMemo(() => {
    const now = new Date();
    const local = (hours: number) => {
      const date = new Date(now.getTime() + hours * 60 * 60 * 1000);
      const pad = (value: number) => String(value).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
    };
    return { start: local(48), end: local(51), doorTime: local(47), saleOpen: local(-1), saleClose: local(36) };
  }, []);

  function capCeiling(item: ClassInput & { id?: string }) {
    if (!published) return 1000;
    const saved = initial?.classes.find((row) => row.id && row.id === item.id);
    return saved?.capPercent ?? item.capPercent ?? 110;
  }

  function updateClass(index: number, patch: Partial<ClassInput>) {
    setClasses((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));
  }

  async function submit(publish: boolean) {
    setBusy(true);
    setError("");
    try {
      await onSubmit(
        {
          name,
          description,
          venue,
          start: start || defaults.start,
          end: end || defaults.end,
          doorTime: doorTime || defaults.doorTime,
          artwork,
          saleOpen: saleOpen || defaults.saleOpen,
          saleClose: saleClose || defaults.saleClose,
          classes: classes.map((item) => ({
            ...item,
            capPercent: item.resaleAllowed ? item.capPercent : null,
          })),
        },
        publish,
        image,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="stack ef"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(false);
      }}
    >
      <div className="card ef-section">
      <p className="fan-kicker ef-wide">01 · The show</p>
      <label className="ef-wide">
        <RequiredLabel>Name</RequiredLabel>
        <input value={name} onChange={(event) => setName(event.target.value)} disabled={published} maxLength={120} />
      </label>
      <label className="ef-wide">
        Description
        <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} />
      </label>
      <label>
        <RequiredLabel>Venue</RequiredLabel>
        <input value={venue} onChange={(event) => setVenue(event.target.value)} disabled={published} maxLength={160} />
      </label>
      <label>
        <RequiredLabel>Start</RequiredLabel>
        <input type="datetime-local" value={start || defaults.start} onChange={(event) => setStart(event.target.value)} />
      </label>
      <label>
        <RequiredLabel>End</RequiredLabel>
        <input type="datetime-local" value={end || defaults.end} onChange={(event) => setEnd(event.target.value)} />
      </label>
      <label>
        <RequiredLabel>Door time</RequiredLabel>
        <input type="datetime-local" value={doorTime || defaults.doorTime} onChange={(event) => setDoorTime(event.target.value)} />
      </label>
      <div className="ef-wide ef-cover"><CoverField eventId={eventId} artwork={artwork} onArtwork={setArtwork} onFile={setImage} /></div>
      <p className="fan-kicker ef-wide">02 · Sale window</p>
      <label>
        <RequiredLabel>Sale opens</RequiredLabel>
        <input type="datetime-local" value={saleOpen || defaults.saleOpen} onChange={(event) => setSaleOpen(event.target.value)} />
      </label>
      <label>
        <RequiredLabel>Sale closes</RequiredLabel>
        <input type="datetime-local" value={saleClose || defaults.saleClose} onChange={(event) => setSaleClose(event.target.value)} />
      </label>
      </div>
      {classes.map((ticketClass, index) => {
        const capMax = capCeiling(ticketClass);
        const ceiling = ticketClass.resaleAllowed && ticketClass.capPercent ? maxResale(ticketClass.facePrice, ticketClass.capPercent) : null;
        return (
          <fieldset key={ticketClass.id ?? index} className="card ef-section ef-class">
            <legend className="fan-kicker">Category {index + 1}</legend>
            <label>
              <RequiredLabel>Category name</RequiredLabel>
              <input value={ticketClass.name} onChange={(event) => updateClass(index, { name: event.target.value })} disabled={published} maxLength={80} />
            </label>
            <label>
              <RequiredLabel>Quantity</RequiredLabel>
              <input type="number" min={1} max={5000} value={ticketClass.quantity} onChange={(event) => updateClass(index, { quantity: Number(event.target.value) })} disabled={published} />
            </label>
            <label>
              <RequiredLabel>Face price (Rp)</RequiredLabel>
              <input type="number" min={1} max={100000000} value={ticketClass.facePrice} onChange={(event) => updateClass(index, { facePrice: Number(event.target.value) })} disabled={published} />
            </label>
            <label>
              <RequiredLabel>Per-person limit</RequiredLabel>
              <input type="number" min={1} max={20} value={ticketClass.perPersonLimit} onChange={(event) => updateClass(index, { perPersonLimit: Number(event.target.value) })} disabled={published} />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={ticketClass.resaleAllowed}
                onChange={(event) => updateClass(index, { resaleAllowed: event.target.checked })}
                disabled={published && !ticketClass.resaleAllowed}
              />
              Resale allowed
            </label>
            {ticketClass.resaleAllowed ? (
              <label>
                <RequiredLabel>Cap (% of face price)</RequiredLabel>
                <input
                  type="number"
                  min={100}
                  max={capMax}
                  value={ticketClass.capPercent ?? 110}
                  onChange={(event) => {
                    const typed = Number(event.target.value);
                    updateClass(index, { capPercent: Number.isFinite(typed) ? Math.min(typed, capMax) : 100 });
                  }}
                />
              </label>
            ) : null}
            {published && ticketClass.resaleAllowed ? <p>The cap can only go down. It is {capMax}% now.</p> : null}
            <p className="ef-preview ef-wide">
              Preview: face price {idr(ticketClass.facePrice)}
              {ceiling !== null ? `, cap ${ticketClass.capPercent}%, maximum resale ${idr(ceiling)}.` : ". Resale is off."}
            </p>
            {published || classes.length < 2 ? null : (
              <button type="button" className="ghost ef-wide" onClick={() => setClasses((current) => current.filter((_, itemIndex) => itemIndex !== index))}>
                Remove category
              </button>
            )}
          </fieldset>
        );
      })}
      {published || classes.length >= 8 ? null : (
        <button type="button" className="ghost ef-add" onClick={() => setClasses((current) => [...current, emptyClass()])}>
          Add category
        </button>
      )}
      {error ? <p className="banner">{error}</p> : null}
      <div className="row ef-actions">
        <button type="submit" className={published ? undefined : "ghost"} disabled={busy || !ready}>
          {published ? "Save changes" : "Save draft"}
        </button>
        {published ? null : (
          <button type="button" disabled={busy || !ready} onClick={() => void submit(true)}>
            Publish
          </button>
        )}
      </div>
    </form>
  );
}

export function formValuesFromEvent(event: {
  name: string;
  description: string;
  venue: string;
  start: string;
  end: string;
  doorTime: string;
  artwork: string;
  saleOpen: string;
  saleClose: string;
  classes: TicketClass[];
}): EventInput & { classes: (ClassInput & { id?: string })[] } {
  return {
    name: event.name,
    description: event.description,
    venue: event.venue,
    start: toLocalInput(event.start),
    end: toLocalInput(event.end),
    doorTime: toLocalInput(event.doorTime),
    artwork: event.artwork,
    saleOpen: toLocalInput(event.saleOpen),
    saleClose: toLocalInput(event.saleClose),
    classes: event.classes.map((item) => ({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      facePrice: item.facePrice,
      perPersonLimit: item.perPersonLimit,
      resaleAllowed: item.resaleAllowed,
      capPercent: item.capPercent,
    })),
  };
}
