import fs from "fs/promises";
import path from "path";

import { createHash, randomInt } from "node:crypto";

import { dataFile } from "@/lib/config";
import { StoreError } from "@/lib/errors";
import { doorPayload, fallbackCode, idr, maxResale, salePhase, timeSlice } from "@/lib/format";
import { allow } from "@/lib/limit";
import { SEED_VERSION, buildSeed } from "@/lib/seed";
import type {
  ClassInput,
  ClassView,
  Db,
  DoorCode,
  EventInput,
  EventRecord,
  Hold,
  HoldView,
  OrganizerEvent,
  Overview,
  Person,
  PersonView,
  PublicEvent,
  ScanResponse,
  ScreenResult,
  Ticket,
  TicketClass,
  TicketDetail,
  TicketView,
} from "@/lib/types";

const HOLD_MS = 10 * 60 * 1000;

let chain: Promise<unknown> = Promise.resolve();

async function readDb(): Promise<Db> {
  try {
    const raw = await fs.readFile(dataFile(), "utf8");
    const parsed = JSON.parse(raw) as Db;
    if (parsed.version !== SEED_VERSION || !Array.isArray(parsed.sessions) || !Array.isArray(parsed.otps)) return buildSeed();
    return parsed;
  } catch {
    return buildSeed();
  }
}

async function persist(db: Db) {
  const file = dataFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(db, null, 2));
}

function withDb<T>(fn: (db: Db) => T): Promise<T> {
  const job = chain.then(async () => {
    const db = await readDb();
    try {
      const result = fn(db);
      await persist(db);
      return result;
    } catch (error) {
      if (error instanceof StoreError) await persist(db);
      throw error;
    }
  });
  chain = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}

function expireHolds(db: Db, now: number) {
  for (const hold of db.holds) {
    if (hold.status === "open" && new Date(hold.expiresAt).getTime() <= now) {
      hold.status = "expired";
      releaseHold(db, hold);
    }
  }
}

function releaseHold(db: Db, hold: Hold) {
  for (const ticketId of hold.ticketIds) {
    const ticket = findTicket(db, ticketId);
    if (ticket.state !== "held") continue;
    if (hold.kind === "primary") {
      ticket.state = "issued";
      ticket.holderId = null;
      ticket.heldForId = null;
    } else {
      ticket.state = "listed";
      ticket.heldForId = null;
    }
    ticket.holdId = null;
  }
}

function touch(db: Db) {
  const now = Date.now();
  expireHolds(db, now);
  db.sessions = db.sessions.filter((session) => new Date(session.expiresAt).getTime() > now);
  db.otps = db.otps.filter((otp) => new Date(otp.expiresAt).getTime() > now);
}

function assertId(id: string) {
  if (!/^[A-Za-z0-9-]{1,80}$/.test(id)) throw new StoreError(400, "Pengenal tidak valid.");
}

function findTicket(db: Db, id: string): Ticket {
  assertId(id);
  const ticket = db.tickets.find((item) => item.id === id || item.ticketNumber === id);
  if (!ticket) throw new StoreError(404, "Tiket tidak ditemukan.");
  return ticket;
}

function findPerson(db: Db, id: string): Person {
  const person = db.people.find((item) => item.id === id);
  if (!person) throw new StoreError(401, "Sesi tidak berlaku.");
  return person;
}

function findEvent(db: Db, id: string): EventRecord {
  assertId(id);
  const record = db.events.find((item) => item.id === id);
  if (!record) throw new StoreError(404, "Acara tidak ditemukan.");
  return record;
}

function findClass(db: Db, id: string): TicketClass {
  assertId(id);
  const record = db.classes.find((item) => item.id === id);
  if (!record) throw new StoreError(404, "Kelas tiket tidak ditemukan.");
  return record;
}

function personView(person: Person): PersonView {
  return {
    id: person.id,
    phone: person.phone,
    displayName: person.displayName,
    phoneVerified: person.phoneVerified,
    identityVerified: person.identityVerified,
    roles: person.roles,
  };
}

function displayName(db: Db, personId: string | null): string {
  if (!personId) return "";
  return db.people.find((person) => person.id === personId)?.displayName ?? "";
}

function countsTowardCap(ticket: Ticket, personId: string): boolean {
  if (ticket.holderId === personId && (ticket.state === "owned" || ticket.state === "listed" || ticket.state === "redeemed" || ticket.state === "held")) {
    return true;
  }
  return ticket.heldForId === personId && ticket.state === "held";
}

function capCount(db: Db, personId: string, classId: string): number {
  return db.tickets.filter((ticket) => ticket.classId === classId && countsTowardCap(ticket, personId)).length;
}

function listingOpen(db: Db, ticket: Ticket): boolean {
  if (ticket.state !== "listed" || ticket.listingPrice === null) return false;
  const ticketClass = findClass(db, ticket.classId);
  if (!ticketClass.resaleAllowed || ticketClass.capPercent === null) return false;
  return ticket.listingPrice <= maxResale(ticketClass.facePrice, ticketClass.capPercent);
}

function classCounts(db: Db, ticketClass: TicketClass) {
  const rows = db.tickets.filter((ticket) => ticket.classId === ticketClass.id);
  const count = (state: Ticket["state"]) => rows.filter((ticket) => ticket.state === state).length;
  return {
    remaining: count("issued"),
    sold: count("owned"),
    held: count("held"),
    listed: count("listed"),
    redeemed: count("redeemed"),
  };
}

function classView(db: Db, ticketClass: TicketClass, event: EventRecord, viewerId: string | null, now: number): ClassView {
  const counts = classCounts(db, ticketClass);
  return {
    id: ticketClass.id,
    name: ticketClass.name,
    facePrice: ticketClass.facePrice,
    perPersonLimit: ticketClass.perPersonLimit,
    resaleAllowed: ticketClass.resaleAllowed,
    capPercent: ticketClass.capPercent,
    maxResalePrice: ticketClass.resaleAllowed && ticketClass.capPercent ? maxResale(ticketClass.facePrice, ticketClass.capPercent) : null,
    quantity: ticketClass.quantity,
    issuedCount: ticketClass.issuedCount,
    ...counts,
    phase: salePhase(now, event.saleOpen, event.saleClose, counts.remaining),
    ownedByViewer: viewerId ? capCount(db, viewerId, ticketClass.id) : null,
  };
}

function cleanPhone(value: unknown): string {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) throw new StoreError(400, "Nomor ponsel tidak valid.");
  return digits;
}

function clip(value: unknown): string {
  return String(value ?? "").replace(/[\u0000-\u001F]/g, "").trim();
}

function requireText(value: unknown, message: string, max = 120): string {
  const text = clip(value);
  if (!text) throw new StoreError(400, message);
  if (text.length > max) throw new StoreError(400, "Text is too long.");
  return text;
}

function optionalText(value: unknown, max: number): string {
  const text = clip(value);
  if (text.length > max) throw new StoreError(400, "Text is too long.");
  return text;
}

function cleanName(value: unknown): string {
  const text = clip(value);
  if (text.length < 2 || text.length > 80) throw new StoreError(400, "Nama di pintu harus 2–80 karakter.");
  return text;
}

function requireTime(value: unknown, message: string): string {
  const text = requireText(value, message, 40);
  const time = new Date(text).getTime();
  const year = new Date(time).getUTCFullYear();
  if (Number.isNaN(time) || year < 2024 || year > 2035) throw new StoreError(400, message);
  return new Date(time).toISOString();
}

function requireInt(value: unknown, message: string, min: number, max = 100_000_000): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new StoreError(400, message);
  return number;
}

function history(db: Db, ticketId: string, type: Db["history"][number]["type"], summary: string) {
  db.history.push({
    id: crypto.randomUUID(),
    ticketId,
    type,
    time: new Date().toISOString(),
    summary,
  });
}

function assertBuyer(person: Person) {
  if (!person.roles.includes("buyer")) throw new StoreError(403, "Akun ini tidak bisa membeli.");
}

function ownHold(db: Db, personId: string, holdId: string): Hold {
  assertId(holdId);
  const person = findPerson(db, personId);
  assertBuyer(person);
  const hold = db.holds.find((item) => item.id === holdId);
  if (!hold || hold.personId !== personId) throw new StoreError(404, "Checkout tidak ditemukan.");
  return hold;
}

function assertOrganizer(person: Person) {
  if (!person.roles.includes("organizer")) throw new StoreError(403, "Akun ini bukan penyelenggara.");
}

function assertDoor(person: Person) {
  if (!person.roles.includes("door")) throw new StoreError(403, "Akun ini tidak bisa memindai.");
}

function codeState(ticket: Ticket, event: EventRecord, now: number): TicketView["codeState"] {
  if (ticket.state === "redeemed") return "redeemed";
  if (ticket.state !== "owned") return "hidden";
  if (now < new Date(event.doorTime).getTime()) return "early";
  if (now > new Date(event.end).getTime()) return "past";
  return "live";
}

function ticketView(db: Db, ticket: Ticket): TicketView {
  const event = findEvent(db, ticket.eventId);
  const ticketClass = findClass(db, ticket.classId);
  const now = Date.now();
  const confirming = ticket.state === "held" && db.holds.some((hold) => hold.id === ticket.holdId && hold.status === "confirming");
  const holderId = ticket.holderId ?? (confirming ? ticket.heldForId : null);
  return {
    id: ticket.id,
    ticketNumber: ticket.ticketNumber,
    state: ticket.state,
    confirming,
    eventId: event.id,
    eventName: event.name,
    classId: ticketClass.id,
    className: ticketClass.name,
    facePrice: ticketClass.facePrice,
    holderName: displayName(db, holderId),
    listingPrice: ticket.listingPrice,
    maxResalePrice: ticketClass.resaleAllowed && ticketClass.capPercent ? maxResale(ticketClass.facePrice, ticketClass.capPercent) : null,
    resaleAllowed: ticketClass.resaleAllowed,
    doorTime: event.doorTime,
    eventStart: event.start,
    eventEnd: event.end,
    mintAddress: ticket.mintAddress,
    holdId: confirming ? ticket.holdId : null,
    codeState: confirming ? "hidden" : codeState(ticket, event, now),
  };
}

function inWallet(db: Db, ticket: Ticket, personId: string): boolean {
  if (ticket.holderId === personId && (ticket.state === "owned" || ticket.state === "listed" || ticket.state === "redeemed")) return true;
  if (ticket.heldForId === personId && ticket.state === "held") {
    return db.holds.some((hold) => hold.id === ticket.holdId && hold.status === "confirming");
  }
  return false;
}

function holdView(db: Db, hold: Hold): HoldView {
  const ticketClass = findClass(db, hold.classId);
  const event = findEvent(db, ticketClass.eventId);
  return {
    id: hold.id,
    status: hold.status,
    kind: hold.kind,
    amount: hold.amount,
    quantity: hold.ticketIds.length,
    className: ticketClass.name,
    eventName: event.name,
    eventId: event.id,
    expiresAt: hold.expiresAt,
    ticketNumbers: hold.ticketIds.map((id) => findTicket(db, id).ticketNumber),
  };
}

function validateEvent(input: EventInput) {
  const start = new Date(input.start).getTime();
  const end = new Date(input.end).getTime();
  const door = new Date(input.doorTime).getTime();
  const saleOpen = new Date(input.saleOpen).getTime();
  const saleClose = new Date(input.saleClose).getTime();
  if (!(end > start)) throw new StoreError(400, "Waktu selesai harus setelah waktu mulai.");
  if (door > end) throw new StoreError(400, "Waktu pintu tidak boleh setelah acara selesai.");
  if (!(saleClose > saleOpen)) throw new StoreError(400, "Penjualan harus tutup setelah dibuka.");
  if (input.classes.length < 1 || input.classes.length > 8) throw new StoreError(400, "Jumlah kelas harus 1 sampai 8.");
  for (const ticketClass of input.classes) {
    if (!ticketClass.name.trim() || ticketClass.name.length > 80) throw new StoreError(400, "Nama kelas wajib diisi.");
    if (ticketClass.quantity < 1 || ticketClass.quantity > 5000) throw new StoreError(400, "Jumlah tiket harus 1 sampai 5000.");
    if (ticketClass.facePrice < 1 || ticketClass.facePrice > 100_000_000) throw new StoreError(400, "Harga tidak valid.");
    if (ticketClass.perPersonLimit < 1 || ticketClass.perPersonLimit > 20) throw new StoreError(400, "Batas per orang harus 1 sampai 20.");
    if (ticketClass.resaleAllowed && (ticketClass.capPercent === null || ticketClass.capPercent < 100 || ticketClass.capPercent > 1000)) {
      throw new StoreError(400, "Batas jual kembali wajib diisi, 100% sampai 1000% dari harga muka.");
    }
  }
}

function readEventInput(body: Record<string, unknown>): EventInput {
  const classesRaw = Array.isArray(body.classes) ? body.classes : [];
  if (classesRaw.length > 8) throw new StoreError(400, "Terlalu banyak kelas.");
  const classes: ClassInput[] = classesRaw.map((item) => {
    const row = item as Record<string, unknown>;
    const resaleAllowed = Boolean(row.resaleAllowed);
    return {
      name: requireText(row.name, "Nama kelas wajib diisi.", 80),
      quantity: requireInt(row.quantity, "Jumlah tiket harus 1 sampai 5000.", 1, 5000),
      facePrice: requireInt(row.facePrice, "Harga tidak valid.", 1, 100_000_000),
      perPersonLimit: requireInt(row.perPersonLimit, "Batas per orang harus 1 sampai 20.", 1, 20),
      resaleAllowed,
      capPercent: resaleAllowed ? requireInt(row.capPercent, "Batas jual kembali tidak valid.", 100, 1000) : null,
    };
  });
  const input: EventInput = {
    name: requireText(body.name, "Nama acara wajib diisi.", 120),
    description: optionalText(body.description, 2000),
    venue: requireText(body.venue, "Tempat wajib diisi.", 160),
    start: requireTime(body.start, "Waktu mulai tidak valid."),
    end: requireTime(body.end, "Waktu selesai tidak valid."),
    doorTime: requireTime(body.doorTime, "Waktu pintu tidak valid."),
    artwork: optionalText(body.artwork, 200),
    saleOpen: requireTime(body.saleOpen, "Waktu buka penjualan tidak valid."),
    saleClose: requireTime(body.saleClose, "Waktu tutup penjualan tidak valid."),
    classes,
  };
  validateEvent(input);
  return input;
}

function mintClass(db: Db, eventId: string, ticketClass: TicketClass) {
  if (ticketClass.issuedCount > 0) return;
  for (let index = 1; index <= ticketClass.quantity; index += 1) {
    const ticketNumber = `SRK-${ticketClass.id.slice(-4).toUpperCase()}-${String(index).padStart(3, "0")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
    const id = crypto.randomUUID();
    db.tickets.push({
      id,
      ticketNumber,
      classId: ticketClass.id,
      eventId,
      state: "issued",
      holderId: null,
      heldForId: null,
      mintAddress: `sim${id.replace(/-/g, "")}`,
      listingPrice: null,
      holdId: null,
    });
    history(db, id, "issued", "Tiket diterbitkan saat acara dipublikasikan.");
  }
  ticketClass.issuedCount = ticketClass.quantity;
}

function screenMessage(outcome: ScreenResult["outcome"], allowed: number): string {
  if (outcome === "step-up") return "Kami perlu pemeriksaan singkat sebelum pembayaran.";
  if (outcome === "limit" && allowed > 0) return `Akun ini bisa membeli ${allowed} tiket untuk kelas ini.`;
  if (outcome === "limit") return "Jumlah tiket untuk identitas ini sudah mencapai batas.";
  return "";
}

function completeHold(db: Db, hold: Hold) {
  const buyer = findPerson(db, hold.personId);
  hold.status = "paid";
  for (const ticketId of hold.ticketIds) {
    const ticket = findTicket(db, ticketId);
    if (hold.kind === "resale") {
      const previous = displayName(db, ticket.holderId);
      ticket.state = "owned";
      ticket.holderId = buyer.id;
      ticket.heldForId = null;
      ticket.listingPrice = null;
      ticket.holdId = null;
      history(db, ticket.id, "resale", `Berpindah dari ${previous} ke ${buyer.displayName} pada harga ${hold.amount / hold.ticketIds.length}.`);
    } else {
      ticket.state = "owned";
      ticket.holderId = buyer.id;
      ticket.heldForId = null;
      ticket.holdId = null;
      history(db, ticket.id, "purchased", `Dibeli oleh ${buyer.displayName}.`);
    }
  }
}

export function resetSimulation() {
  return withDb((db) => {
    const next = buildSeed();
    db.version = next.version;
    db.people = next.people;
    db.events = next.events;
    db.classes = next.classes;
    db.tickets = next.tickets;
    db.holds = next.holds;
    db.history = next.history;
    db.attempts = next.attempts;
    db.sessions = next.sessions;
    db.otps = next.otps;
    return { reset: true };
  });
}

function otpHash(phone: string, code: string): string {
  return createHash("sha256").update(`${phone}\0${code}`).digest("hex");
}

export function requestOtp(phoneValue: unknown) {
  return withDb((db) => {
    touch(db);
    const phone = cleanPhone(phoneValue);
    if (!allow(`otp:${phone}`, 5, 10 * 60 * 1000)) {
      throw new StoreError(429, "Too many attempts. Try again shortly.");
    }
    db.otps = db.otps.filter((otp) => otp.phone !== phone);
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    db.otps.push({ phone, codeHash: otpHash(phone, code), expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(), attempts: 0 });
    console.log(`login code for ${phone} is ${code}`);
    return { sent: true };
  });
}

export function verifyOtp(phoneValue: unknown, code: unknown) {
  return withDb((db) => {
    touch(db);
    const phone = cleanPhone(phoneValue);
    if (!allow(`verify:${phone}`, 10, 10 * 60 * 1000)) {
      throw new StoreError(429, "Too many attempts. Try again shortly.");
    }
    const otp = db.otps.find((item) => item.phone === phone);
    if (!otp) throw new StoreError(401, "Minta kode dulu.");
    if (otp.attempts >= 5) {
      db.otps = db.otps.filter((item) => item.phone !== phone);
      throw new StoreError(429, "Too many attempts. Request a new code.");
    }
    if (!/^\d{6}$/.test(String(code ?? ""))) {
      otp.attempts += 1;
      throw new StoreError(401, "Kode tidak tepat.");
    }
    if (otpHash(phone, String(code ?? "")) !== otp.codeHash) {
      otp.attempts += 1;
      throw new StoreError(401, "Kode tidak tepat.");
    }
    db.otps = db.otps.filter((item) => item.phone !== phone);
    let person = db.people.find((item) => item.phone === phone);
    if (!person) {
      person = {
        id: crypto.randomUUID(),
        phone,
        displayName: "",
        phoneVerified: true,
        identityVerified: false,
        identityMethod: null,
        roles: ["buyer"],
        stepUpSatisfied: false,
      };
      db.people.push(person);
    }
    person.phoneVerified = true;
    const sessionId = crypto.randomUUID();
    db.sessions.push({
      id: sessionId,
      personId: person.id,
      expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
    });
    return { person: personView(person), sessionId };
  });
}

export function personBySession(token: string) {
  return withDb((db) => {
    touch(db);
    if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
    const session = db.sessions.find((item) => item.id === token);
    if (!session) return null;
    const person = db.people.find((item) => item.id === session.personId);
    return person ? personView(person) : null;
  });
}

export function revokeSession(token: string) {
  return withDb((db) => {
    db.sessions = db.sessions.filter((item) => item.id !== token);
    return { loggedOut: true };
  });
}

export function saveIdentity(personId: string, body: Record<string, unknown>) {
  return withDb((db) => {
    const person = findPerson(db, personId);
    assertBuyer(person);
    const name = cleanName(body.displayName);
    const method = body.method === "face" || body.method === "linked-account" ? body.method : null;
    if (!method) throw new StoreError(400, "Choose a check.");
    person.displayName = name;
    person.identityVerified = true;
    person.identityMethod = method;
    return personView(person);
  });
}

export function submitStepUp(personId: string, pass: boolean) {
  return withDb((db) => {
    const person = findPerson(db, personId);
    assertBuyer(person);
    if (!person.identityVerified) throw new StoreError(403, "Selesaikan pemeriksaan identitas dulu.", "identity");
    if (!pass) return { passed: false };
    person.stepUpSatisfied = true;
    return { passed: true };
  });
}

export function listEvents() {
  return withDb((db) => {
    touch(db);
    const now = Date.now();
    return {
      events: db.events
        .filter((event) => event.status === "published")
        .map((event) => {
          const classes = db.classes.filter((item) => item.eventId === event.id);
          const prices = classes.map((item) => item.facePrice);
          const remaining = classes.reduce((sum, item) => sum + classCounts(db, item).remaining, 0);
          const phase = salePhase(now, event.saleOpen, event.saleClose, remaining);
          return {
            id: event.id,
            name: event.name,
            venue: event.venue,
            start: event.start,
            lowestFacePrice: prices.length ? Math.min(...prices) : 0,
            soldOut: remaining === 0,
            phase: remaining === 0 && phase === "open" ? "soldout" : phase,
          };
        }),
    };
  });
}

export function getPublicEvent(eventId: string, viewerId: string | null) {
  return withDb((db) => {
    touch(db);
    const event = findEvent(db, eventId);
    if (event.status !== "published") throw new StoreError(404, "Acara tidak ditemukan.");
    const now = Date.now();
    const classes = db.classes.filter((item) => item.eventId === event.id).map((item) => classView(db, item, event, viewerId, now));
    const listings = db.tickets
      .filter((ticket) => ticket.eventId === event.id && listingOpen(db, ticket))
      .map((ticket) => ({
        ticketId: ticket.id,
        ticketNumber: ticket.ticketNumber,
        classId: ticket.classId,
        className: findClass(db, ticket.classId).name,
        price: ticket.listingPrice ?? 0,
        sellerName: displayName(db, ticket.holderId),
        mine: viewerId !== null && ticket.holderId === viewerId,
      }));
    const payload: PublicEvent = {
      id: event.id,
      name: event.name,
      description: event.description,
      venue: event.venue,
      artwork: event.artwork,
      start: event.start,
      end: event.end,
      doorTime: event.doorTime,
      saleOpen: event.saleOpen,
      saleClose: event.saleClose,
      classes,
      listings,
    };
    return payload;
  });
}

function recordScreen(db: Db, person: Person, classId: string, requested: number, outcome: ScreenResult["outcome"], allowed: number): ScreenResult {
  const groupId = outcome === "allow" ? null : outcome === "step-up" ? "g-step" : "g-cap";
  const attempt = {
    id: crypto.randomUUID(),
    personId: person.id,
    classId,
    requestedQuantity: requested,
    outcome,
    allowedQuantity: allowed,
    groupId,
    time: new Date().toISOString(),
  };
  db.attempts.push(attempt);
  return { outcome, allowedQuantity: allowed, message: screenMessage(outcome, allowed), attemptId: attempt.id };
}

export function screenPurchase(personId: string, body: Record<string, unknown>) {
  return withDb((db) => {
    touch(db);
    const person = findPerson(db, personId);
    assertBuyer(person);
    if (!person.identityVerified) throw new StoreError(403, "Selesaikan pemeriksaan identitas dulu.", "identity");
    const now = Date.now();

    if (body.ticketId) {
      const ticket = findTicket(db, String(body.ticketId));
      if (ticket.holderId === person.id && ticket.state === "listed") throw new StoreError(400, "Kamu tidak bisa membeli listing milikmu.");
      if (!listingOpen(db, ticket)) throw new StoreError(409, "Listing ini tidak tersedia.");
      const event = findEvent(db, ticket.eventId);
      if (now > new Date(event.end).getTime()) throw new StoreError(409, "Acara sudah selesai.");
      const allowance = findClass(db, ticket.classId).perPersonLimit - capCount(db, person.id, ticket.classId);
      if (allowance <= 0) return recordScreen(db, person, ticket.classId, 1, "limit", 0);
      if (person.phone.endsWith("99") && !person.stepUpSatisfied) return recordScreen(db, person, ticket.classId, 1, "step-up", 1);
      return recordScreen(db, person, ticket.classId, 1, "allow", 1);
    }

    const ticketClass = findClass(db, String(body.classId ?? ""));
    const event = findEvent(db, ticketClass.eventId);
    const quantity = requireInt(body.quantity, "Jumlah harus 1 sampai 20.", 1, 20);
    if (event.status !== "published") throw new StoreError(404, "Acara tidak ditemukan.");
    if (now < new Date(event.saleOpen).getTime()) throw new StoreError(409, "Penjualan belum buka.");
    if (now > new Date(event.saleClose).getTime()) throw new StoreError(409, "Penjualan sudah tutup.");
    const remaining = classCounts(db, ticketClass).remaining;
    if (remaining < 1) throw new StoreError(409, "Tiket kelas ini habis.");
    const allowance = ticketClass.perPersonLimit - capCount(db, person.id, ticketClass.id);
    if (allowance <= 0) return recordScreen(db, person, ticketClass.id, quantity, "limit", 0);
    if (quantity > allowance || quantity > remaining) {
      return recordScreen(db, person, ticketClass.id, quantity, "limit", Math.min(allowance, remaining));
    }
    if (person.phone.endsWith("99") && !person.stepUpSatisfied) return recordScreen(db, person, ticketClass.id, quantity, "step-up", quantity);
    return recordScreen(db, person, ticketClass.id, quantity, "allow", quantity);
  });
}

export function createHold(personId: string, body: Record<string, unknown>) {
  return withDb((db) => {
    touch(db);
    const person = findPerson(db, personId);
    assertBuyer(person);
    if (!person.identityVerified) throw new StoreError(403, "Selesaikan pemeriksaan identitas dulu.", "identity");
    if (person.phone.endsWith("99") && !person.stepUpSatisfied) {
      throw new StoreError(409, "Pemeriksaan singkat belum selesai.", "step-up");
    }
    const now = Date.now();

    let chosen: Ticket[] = [];
    let amount = 0;
    let kind: Hold["kind"] = "primary";
    let classId = "";

    if (body.ticketId) {
      const ticket = findTicket(db, String(body.ticketId));
      const event = findEvent(db, ticket.eventId);
      if (ticket.holderId === person.id && ticket.state === "listed") throw new StoreError(400, "Kamu tidak bisa membeli listing milikmu.");
      if (!listingOpen(db, ticket) || ticket.listingPrice === null) throw new StoreError(409, "Listing ini tidak tersedia.");
      if (now > new Date(event.end).getTime()) throw new StoreError(409, "Acara sudah selesai.");
      const ticketClass = findClass(db, ticket.classId);
      if (capCount(db, person.id, ticket.classId) >= ticketClass.perPersonLimit) {
        throw new StoreError(409, "Jumlah tiket untuk identitas ini sudah mencapai batas.");
      }
      chosen = [ticket];
      amount = ticket.listingPrice;
      kind = "resale";
      classId = ticket.classId;
      ticket.state = "held";
      ticket.heldForId = person.id;
    } else {
      const ticketClass = findClass(db, String(body.classId ?? ""));
      const event = findEvent(db, ticketClass.eventId);
      const quantity = requireInt(body.quantity, "Jumlah harus 1 sampai 20.", 1, 20);
      if (now < new Date(event.saleOpen).getTime()) throw new StoreError(409, "Penjualan belum buka.");
      if (now > new Date(event.saleClose).getTime()) throw new StoreError(409, "Penjualan sudah tutup.");
      const allowance = ticketClass.perPersonLimit - capCount(db, person.id, ticketClass.id);
      if (quantity > allowance) throw new StoreError(409, screenMessage("limit", Math.max(allowance, 0)));
      const available = db.tickets.filter((ticket) => ticket.classId === ticketClass.id && ticket.state === "issued");
      if (available.length < quantity) throw new StoreError(409, "Tiket kelas ini habis.");
      chosen = available.slice(0, quantity);
      amount = ticketClass.facePrice * quantity;
      classId = ticketClass.id;
      for (const ticket of chosen) {
        ticket.state = "held";
        ticket.heldForId = person.id;
      }
    }

    const hold: Hold = {
      id: crypto.randomUUID(),
      personId: person.id,
      ticketIds: chosen.map((ticket) => ticket.id),
      classId,
      amount,
      status: "open",
      kind,
      expiresAt: new Date(now + HOLD_MS).toISOString(),
    };
    for (const ticket of chosen) ticket.holdId = hold.id;
    db.holds.push(hold);
    return { hold: holdView(db, hold) };
  });
}

export function getHold(personId: string, holdId: string) {
  return withDb((db) => {
    touch(db);
    const hold = ownHold(db, personId, holdId);
    return { hold: holdView(db, hold) };
  });
}

export function cancelHold(personId: string, holdId: string) {
  return withDb((db) => {
    touch(db);
    const hold = ownHold(db, personId, holdId);
    if (hold.status !== "open") throw new StoreError(409, "Checkout ini sudah selesai.");
    hold.status = "cancelled";
    releaseHold(db, hold);
    return { hold: holdView(db, hold) };
  });
}

export function payHold(personId: string, holdId: string, result: unknown) {
  return withDb((db) => {
    touch(db);
    const hold = ownHold(db, personId, holdId);
    if (hold.status === "paid") return { hold: holdView(db, hold), tickets: hold.ticketIds.map((id) => ticketView(db, findTicket(db, id))) };
    if (hold.status !== "open") throw new StoreError(409, "Pembayaran ini tidak bisa dilanjutkan.");
    if (result === "fail") {
      hold.status = "failed";
      releaseHold(db, hold);
      return { hold: holdView(db, hold), tickets: [] };
    }
    if (result === "confirming") {
      hold.status = "confirming";
      return { hold: holdView(db, hold), tickets: hold.ticketIds.map((id) => ticketView(db, findTicket(db, id))) };
    }
    if (result !== "success") throw new StoreError(400, "Hasil pembayaran tidak dikenal.");
    completeHold(db, hold);
    return { hold: holdView(db, hold), tickets: hold.ticketIds.map((id) => ticketView(db, findTicket(db, id))) };
  });
}

export function retryHold(personId: string, holdId: string) {
  return withDb((db) => {
    touch(db);
    const hold = ownHold(db, personId, holdId);
    if (hold.status === "paid") return { hold: holdView(db, hold), tickets: hold.ticketIds.map((id) => ticketView(db, findTicket(db, id))) };
    if (hold.status !== "confirming") throw new StoreError(409, "Tidak ada pencatatan yang tertunda.");
    completeHold(db, hold);
    return { hold: holdView(db, hold), tickets: hold.ticketIds.map((id) => ticketView(db, findTicket(db, id))) };
  });
}

export function wallet(personId: string) {
  return withDb((db) => {
    touch(db);
    const person = findPerson(db, personId);
    assertBuyer(person);
    const now = Date.now();
    const mine = db.tickets.filter((ticket) => inWallet(db, ticket, personId)).map((ticket) => ticketView(db, ticket));
    const upcoming = mine.filter((ticket) => ticket.state !== "redeemed" && new Date(ticket.eventEnd).getTime() >= now);
    const past = mine.filter((ticket) => !upcoming.includes(ticket));
    return { upcoming, past };
  });
}

export function ticketDetail(personId: string, ticketId: string) {
  return withDb((db) => {
    touch(db);
    assertBuyer(findPerson(db, personId));
    const ticket = findTicket(db, ticketId);
    if (!inWallet(db, ticket, personId)) throw new StoreError(403, "Tiket ini bukan milikmu.");
    const view = ticketView(db, ticket);
    const detail: TicketDetail = {
      ...view,
      authenticity: "Tiket ini unik. Kepemilikannya tercatat.",
      history: db.history
        .filter((item) => item.ticketId === ticket.id)
        .map((item) => ({ type: item.type, time: item.time, summary: item.summary })),
    };
    return detail;
  });
}

export function ticketCode(personId: string, ticketId: string) {
  return withDb((db) => {
    touch(db);
    assertBuyer(findPerson(db, personId));
    const ticket = findTicket(db, ticketId);
    if (ticket.holderId !== personId) throw new StoreError(403, "Tiket ini bukan milikmu.");
    const event = findEvent(db, ticket.eventId);
    const now = Date.now();
    if (ticket.state === "redeemed") throw new StoreError(409, "Tiket ini sudah dipakai.", "redeemed");
    if (ticket.state !== "owned") throw new StoreError(409, "Kode tidak ditampilkan untuk tiket yang sedang dijual atau ditahan.", "hidden");
    if (now < new Date(event.doorTime).getTime()) throw new StoreError(409, "Kode muncul mulai waktu pintu.", "early");
    if (now > new Date(event.end).getTime()) throw new StoreError(409, "Waktu masuk sudah lewat.", "past");
    const slice = timeSlice(now);
    const payload: DoorCode = {
      payload: doorPayload(ticket.ticketNumber, slice),
      fallback: fallbackCode(ticket.ticketNumber, slice),
      expiresAt: new Date((slice + 1) * 30_000).toISOString(),
    };
    return payload;
  });
}

export function createListing(personId: string, ticketId: string, priceValue: unknown) {
  return withDb((db) => {
    touch(db);
    const person = findPerson(db, personId);
    assertBuyer(person);
    const ticket = findTicket(db, ticketId);
    if (ticket.holderId !== person.id || ticket.state !== "owned") throw new StoreError(409, "Tiket ini tidak bisa dijual.");
    const ticketClass = findClass(db, ticket.classId);
    const event = findEvent(db, ticket.eventId);
    if (Date.now() > new Date(event.end).getTime()) throw new StoreError(409, "Acara sudah selesai.");
    if (!ticketClass.resaleAllowed || ticketClass.capPercent === null) throw new StoreError(409, "Kelas ini tidak membuka jual kembali.");
    const price = requireInt(priceValue, "Harga tidak valid.", 1, 100_000_000);
    const ceiling = maxResale(ticketClass.facePrice, ticketClass.capPercent);
    if (price > ceiling) throw new StoreError(400, `Harga di atas batas ${idr(ceiling)}.`);
    ticket.state = "listed";
    ticket.listingPrice = price;
    history(db, ticket.id, "listed", `Dijual kembali pada harga ${price}.`);
    return ticketView(db, ticket);
  });
}

export function cancelListing(personId: string, ticketId: string) {
  return withDb((db) => {
    touch(db);
    assertBuyer(findPerson(db, personId));
    const ticket = findTicket(db, ticketId);
    if (ticket.holderId !== personId) throw new StoreError(403, "Tiket ini bukan milikmu.");
    if (ticket.state === "held") throw new StoreError(409, "Listing sedang di checkout.");
    if (ticket.state !== "listed") throw new StoreError(409, "Tiket ini tidak sedang dijual.");
    ticket.state = "owned";
    ticket.listingPrice = null;
    return ticketView(db, ticket);
  });
}

export function organizerEvents(personId: string) {
  return withDb((db) => {
    const person = findPerson(db, personId);
    assertOrganizer(person);
    return {
      events: db.events
        .filter((event) => event.organizerId === person.id)
        .map((event) => ({ id: event.id, name: event.name, status: event.status, start: event.start, venue: event.venue })),
    };
  });
}

export function createOrganizerEvent(personId: string, body: Record<string, unknown>) {
  return withDb((db) => {
    const person = findPerson(db, personId);
    assertOrganizer(person);
    const input = readEventInput(body);
    const eventId = crypto.randomUUID();
    const record: EventRecord = {
      id: eventId,
      organizerId: person.id,
      name: input.name,
      description: input.description,
      venue: input.venue,
      start: input.start,
      end: input.end,
      doorTime: input.doorTime,
      artwork: input.artwork,
      saleOpen: input.saleOpen,
      saleClose: input.saleClose,
      status: "draft",
    };
    db.events.push(record);
    for (const item of input.classes) {
      db.classes.push({
        id: crypto.randomUUID(),
        eventId,
        name: item.name.trim(),
        quantity: item.quantity,
        facePrice: item.facePrice,
        perPersonLimit: item.perPersonLimit,
        resaleAllowed: item.resaleAllowed,
        capPercent: item.capPercent,
        issuedCount: 0,
      });
    }
    return organizerEvent(db, eventId);
  });
}

function organizerEvent(db: Db, eventId: string): OrganizerEvent {
  const event = findEvent(db, eventId);
  return { ...event, classes: db.classes.filter((item) => item.eventId === event.id) };
}

export function getOrganizerEvent(personId: string, eventId: string) {
  return withDb((db) => {
    const person = findPerson(db, personId);
    assertOrganizer(person);
    const event = findEvent(db, eventId);
    if (event.organizerId !== person.id) throw new StoreError(403, "Bukan acaramu.");
    return organizerEvent(db, event.id);
  });
}

export function updateOrganizerEvent(personId: string, eventId: string, body: Record<string, unknown>) {
  return withDb((db) => {
    const person = findPerson(db, personId);
    assertOrganizer(person);
    const event = findEvent(db, eventId);
    if (event.organizerId !== person.id) throw new StoreError(403, "Bukan acaramu.");
    if (event.status === "draft") {
      const input = readEventInput(body);
      event.name = input.name;
      event.description = input.description;
      event.venue = input.venue;
      event.start = input.start;
      event.end = input.end;
      event.doorTime = input.doorTime;
      event.artwork = input.artwork;
      event.saleOpen = input.saleOpen;
      event.saleClose = input.saleClose;
      db.classes = db.classes.filter((item) => item.eventId !== event.id);
      for (const item of input.classes) {
        db.classes.push({
          id: crypto.randomUUID(),
          eventId: event.id,
          name: item.name.trim(),
          quantity: item.quantity,
          facePrice: item.facePrice,
          perPersonLimit: item.perPersonLimit,
          resaleAllowed: item.resaleAllowed,
          capPercent: item.capPercent,
          issuedCount: 0,
        });
      }
      return organizerEvent(db, event.id);
    }

    const description = "description" in body ? optionalText(body.description, 2000) : event.description;
    const artwork = "artwork" in body ? optionalText(body.artwork, 200) : event.artwork;
    const rows = Array.isArray(body.classes) ? body.classes : [];
    const changes: { ticketClass: TicketClass; resaleOff: boolean; nextCap: number | null }[] = [];
    for (const raw of rows) {
      const row = raw as Record<string, unknown>;
      const ticketClass = db.classes.find((item) => item.id === row.id && item.eventId === event.id);
      if (!ticketClass) continue;
      if (row.resaleAllowed === true && !ticketClass.resaleAllowed) {
        throw new StoreError(400, "Jual kembali yang sudah dimatikan tidak bisa dibuka lagi.");
      }
      let nextCap: number | null = null;
      if (row.capPercent !== undefined && row.capPercent !== null && ticketClass.capPercent !== null) {
        nextCap = requireInt(row.capPercent, "Batas jual kembali tidak valid.", 100, 1000);
        if (nextCap > ticketClass.capPercent) throw new StoreError(400, "Batas jual kembali tidak bisa dilonggarkan.");
      }
      changes.push({ ticketClass, resaleOff: row.resaleAllowed === false, nextCap });
    }
    event.description = description;
    event.artwork = artwork;
    for (const change of changes) {
      if (change.resaleOff) change.ticketClass.resaleAllowed = false;
      if (change.nextCap !== null) change.ticketClass.capPercent = change.nextCap;
    }
    return organizerEvent(db, event.id);
  });
}

export function publishOrganizerEvent(personId: string, eventId: string) {
  return withDb((db) => {
    const person = findPerson(db, personId);
    assertOrganizer(person);
    const event = findEvent(db, eventId);
    if (event.organizerId !== person.id) throw new StoreError(403, "Bukan acaramu.");
    const classes = db.classes.filter((item) => item.eventId === event.id);
    validateEvent({
      name: event.name,
      description: event.description,
      venue: event.venue,
      start: event.start,
      end: event.end,
      doorTime: event.doorTime,
      artwork: event.artwork,
      saleOpen: event.saleOpen,
      saleClose: event.saleClose,
      classes: classes.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        facePrice: item.facePrice,
        perPersonLimit: item.perPersonLimit,
        resaleAllowed: item.resaleAllowed,
        capPercent: item.capPercent,
      })),
    });
    for (const ticketClass of classes) mintClass(db, event.id, ticketClass);
    event.status = "published";
    return organizerEvent(db, event.id);
  });
}

export function eventOverview(personId: string, eventId: string) {
  return withDb((db) => {
    touch(db);
    const person = findPerson(db, personId);
    assertOrganizer(person);
    const event = findEvent(db, eventId);
    if (event.organizerId !== person.id) throw new StoreError(403, "Bukan acaramu.");
    const now = Date.now();
    const classes = db.classes.filter((item) => item.eventId === event.id).map((item) => classView(db, item, event, null, now));
    const classIds = new Set(classes.map((item) => item.id));
    const attempts = db.attempts.filter((item) => classIds.has(item.classId));
    const suspicious = attempts.filter((item) => item.outcome !== "allow");
    const groups = new Set(suspicious.map((item) => item.groupId).filter((id): id is string => Boolean(id)));
    const steppedUp = attempts.filter((item) => item.outcome === "step-up").length;
    const limited = attempts.filter((item) => item.outcome === "limit").length;
    const allowed = attempts.filter((item) => item.outcome === "allow").length;
    const overview: Overview = {
      event,
      classes,
      risk: {
        suspiciousAttempts: suspicious.length,
        groups: groups.size,
        allowed,
        steppedUp,
        limited,
        sentence:
          suspicious.length > 0
            ? `${suspicious.length} percobaan pembelian yang mencurigakan dari ${groups.size} kelompok.`
            : "Belum ada percobaan yang mencurigakan.",
      },
    };
    return overview;
  });
}

export function doorEvents(personId: string) {
  return withDb((db) => {
    const person = findPerson(db, personId);
    assertDoor(person);
    return {
      events: db.events
        .filter((event) => event.status === "published")
        .map((event) => ({ id: event.id, name: event.name, venue: event.venue, doorTime: event.doorTime, end: event.end })),
    };
  });
}

export function scanCode(personId: string, eventId: string, codeValue: unknown) {
  return withDb((db) => {
    touch(db);
    const person = findPerson(db, personId);
    assertDoor(person);
    const event = findEvent(db, eventId);
    const code = String(codeValue ?? "").trim();
    if (code.length < 6 || code.length > 80) throw new StoreError(400, "Kode tidak valid.");
    const now = Date.now();
    const current = timeSlice(now);
    let ticket: Ticket | undefined;
    let slice: number | null = null;

    const parts = code.split(".");
    if (parts.length === 3 && parts[0] === "SRK") {
      ticket = db.tickets.find((item) => item.ticketNumber === parts[1]);
      slice = Number(parts[2]);
    } else if (/^\d{6}$/.test(code)) {
      const ownedHere = db.tickets.filter((item) => item.eventId === event.id);
      ticket = ownedHere.find((item) => fallbackCode(item.ticketNumber, current) === code);
      if (ticket) slice = current;
      if (!ticket) {
        const previous = ownedHere.find((item) => fallbackCode(item.ticketNumber, current - 1) === code);
        if (previous) {
          return { result: "expired", holderName: null, className: null, ticketNumber: previous.ticketNumber } satisfies ScanResponse;
        }
      }
    }

    if (!ticket || slice === null || Number.isNaN(slice)) {
      return { result: "not_valid", holderName: null, className: null, ticketNumber: null } satisfies ScanResponse;
    }
    if (ticket.eventId !== event.id) {
      return { result: "wrong_event", holderName: null, className: null, ticketNumber: ticket.ticketNumber } satisfies ScanResponse;
    }
    if (slice !== current) {
      return { result: "expired", holderName: null, className: null, ticketNumber: ticket.ticketNumber } satisfies ScanResponse;
    }
    if (ticket.state === "redeemed") {
      return {
        result: "already_used",
        holderName: displayName(db, ticket.holderId),
        className: findClass(db, ticket.classId).name,
        ticketNumber: ticket.ticketNumber,
      } satisfies ScanResponse;
    }
    if (ticket.state !== "owned") {
      return { result: "not_valid", holderName: null, className: null, ticketNumber: ticket.ticketNumber } satisfies ScanResponse;
    }
    if (now < new Date(event.doorTime).getTime() || now > new Date(event.end).getTime()) {
      return { result: "not_valid", holderName: null, className: null, ticketNumber: ticket.ticketNumber } satisfies ScanResponse;
    }
    ticket.state = "redeemed";
    history(db, ticket.id, "redeemed", "Masuk lewat pemindaian pintu.");
    return {
      result: "admit",
      holderName: displayName(db, ticket.holderId),
      className: findClass(db, ticket.classId).name,
      ticketNumber: ticket.ticketNumber,
    } satisfies ScanResponse;
  });
}
