"use server";

// Car rental fleet: vehicles, bookings on rental jobs (never overlapping),
// hand-over and return (tied to the job's vehicle rows), and extensions
// approved by a manager who didn't ask for them.
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireJobAccess, requirePermission, type CurrentUser } from "@/lib/session";
import { audit } from "@/lib/audit";
import { detailsOf } from "@/lib/jobs";
import { optionLists } from "@/lib/service-forms/server";
import { makerCheckerError } from "@/lib/maker-checker";
import { notify, usersWithPermission } from "@/lib/handover";
import { bookingMove, clash, notBookable, orderMoment, type BookingStatus } from "@/lib/fleet-rules";

type State = { error: string | null };
const ok: State = { error: null };
const text = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? "").trim().slice(0, max);
const day = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null);

function refresh(jobId?: string) {
  revalidatePath("/fleet");
  if (jobId) revalidatePath(`/jobs/${jobId}`);
}

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------

export async function saveVehicleAction(id: string | null, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("catalog.manage");
  const plate = text(fd, "plate", 30).toUpperCase().replace(/\s+/g, " ");
  if (plate.length < 2) return { error: "Enter the plate number." };
  const vehicleType = text(fd, "vehicleType", 60);
  const types = (await optionLists()).VEHICLE_TYPES ?? [];
  if (!types.includes(vehicleType)) return { error: "Choose the vehicle type (the list is under Settings -> Dropdown lists)." };
  const seatsRaw = text(fd, "seats", 3);
  const seats = seatsRaw === "" ? null : Number(seatsRaw);
  if (seats !== null && (!Number.isInteger(seats) || seats < 1 || seats > 99)) return { error: "Seats is a whole number." };
  const ownership = text(fd, "ownership", 10) === "HIRED" ? "HIRED" : "OWNED";
  const vendorId = ownership === "HIRED" ? text(fd, "vendorId", 50) || null : null;
  const insuranceRaw = text(fd, "insuranceExpiry", 10);
  const serviceRaw = text(fd, "serviceDue", 10);
  if ((insuranceRaw && !day(insuranceRaw)) || (serviceRaw && !day(serviceRaw))) return { error: "Enter dates as dates." };
  const data = {
    plate,
    vehicleType,
    makeModel: text(fd, "makeModel", 100) || null,
    seats,
    ownership,
    vendorId,
    insuranceExpiry: insuranceRaw ? day(insuranceRaw) : null,
    serviceDue: serviceRaw ? day(serviceRaw) : null,
    active: id ? fd.get("active") === "on" : true,
    notes: text(fd, "notes", 1000) || null,
  } as const;
  const same = await prisma.vehicle.findUnique({ where: { plate } });
  if (same && same.id !== id) return { error: `${plate} is already in the fleet.` };
  await prisma.$transaction(async (tx) => {
    const before = id ? await tx.vehicle.findUniqueOrThrow({ where: { id } }) : null;
    const v = id ? await tx.vehicle.update({ where: { id }, data }) : await tx.vehicle.create({ data });
    await audit(tx, user, {
      action: id ? "VEHICLE_UPDATED" : "VEHICLE_ADDED",
      module: "Fleet",
      entityType: "Vehicle",
      entityId: v.id,
      reference: v.plate,
      message: `${id ? "Updated" : "Added"} vehicle ${v.plate} (${v.vehicleType}${v.makeModel ? `, ${v.makeModel}` : ""}${v.active ? "" : ", out of service"}).`,
      ...(before ? { before: { active: before.active, insuranceExpiry: before.insuranceExpiry?.toISOString() ?? null, serviceDue: before.serviceDue?.toISOString() ?? null } } : {}),
      after: { active: v.active, insuranceExpiry: v.insuranceExpiry?.toISOString() ?? null, serviceDue: v.serviceDue?.toISOString() ?? null },
    });
  });
  refresh();
  return ok;
}

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------

// Locks the vehicle row so two bookings of the same vehicle can't be checked
// and saved at the same time.
async function lockVehicle(tx: Prisma.TransactionClient, vehicleId: string) {
  await tx.$queryRaw`SELECT id FROM "vehicles" WHERE id = ${vehicleId} FOR UPDATE`;
}

export async function bookVehicleAction(jobId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { jobNumber: true, status: true, details: true, service: { select: { category: true } } } });
  if (job.service.category !== "VEHICLE") return { error: "Vehicles are booked on car rental jobs." };
  if (job.status === "CLOSED" || job.status === "CANCELLED" || job.status === "COMPLETED") return { error: `The job is ${job.status.toLowerCase()}.` };
  const d = detailsOf(job.details);
  // The rental period from the order; or entered here for jobs without one.
  const start = orderMoment(d.pickupAt) ?? orderMoment(text(fd, "startsAt", 16));
  const end = orderMoment(d.returnAt) ?? orderMoment(text(fd, "endsAt", 16));
  if (!start || !end) return { error: "Enter the pickup and return date and time." };
  if (end <= start) return { error: "The return must be after the pickup." };
  const vehicleId = text(fd, "vehicleId", 50);
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
  if (!vehicle) return { error: "Choose a vehicle." };
  const bad = notBookable(vehicle, end);
  if (bad) return { error: `${vehicle.plate}: ${bad}` };
  const wanted = typeof d.vehicles === "number" ? d.vehicles : null;
  try {
    await prisma.$transaction(async (tx) => {
      await lockVehicle(tx, vehicleId);
      const existing = await tx.vehicleBooking.findMany({ where: { vehicleId }, include: { job: { select: { jobNumber: true } } } });
      const c = clash(existing, start, end);
      if (c) throw new Error(`${vehicle.plate} is already booked on ${c.job.jobNumber} from ${c.startsAt.toISOString().slice(0, 16).replace("T", " ")} to ${c.endsAt.toISOString().slice(0, 16).replace("T", " ")}.`);
      if (wanted !== null && (await tx.vehicleBooking.count({ where: { jobId, status: { in: ["BOOKED", "OUT"] } } })) >= wanted) {
        throw new Error(`The order is for ${wanted} vehicle${wanted === 1 ? "" : "s"} -- they're all booked. Change the order first.`);
      }
      const b = await tx.vehicleBooking.create({ data: { vehicleId, jobId, startsAt: start, endsAt: end, createdById: user.id } });
      await audit(tx, user, {
        action: "VEHICLE_BOOKED",
        module: "Fleet",
        entityType: "VehicleBooking",
        entityId: b.id,
        reference: job.jobNumber,
        jobId,
        message: `${vehicle.plate} booked for ${job.jobNumber}: ${start.toISOString().slice(0, 16).replace("T", " ")} to ${end.toISOString().slice(0, 16).replace("T", " ")}.`,
      });
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't book the vehicle." };
  }
  refresh(jobId);
  return ok;
}

async function loadBooking(id: string) {
  return prisma.vehicleBooking.findUniqueOrThrow({ where: { id }, include: { vehicle: true, job: { select: { id: true, jobNumber: true } } } });
}

async function moveBooking(user: CurrentUser, id: string, step: "handOut" | "return" | "cancel", reason?: string) {
  const b = await loadBooking(id);
  const to = bookingMove(step, b.status as BookingStatus);
  if (!to) return { error: `This booking is ${b.status.toLowerCase()} -- that isn't possible now.` };
  const plate = b.vehicle.plate;
  if (step === "return") {
    // The return (odometer, fuel, damage) is recorded on the job's vehicle row first.
    const row = await prisma.jobLine.findFirst({ where: { jobId: b.jobId, kind: "VEHICLE", reference: plate } });
    if (!row || row.status !== "yes") return { error: `Record the return of ${plate} on the vehicle row (Order details: returned, odometer, fuel) first.` };
  }
  try {
    await prisma.$transaction(async (tx) => {
      const n = await tx.vehicleBooking.updateMany({
        where: { id, status: b.status },
        data: { status: to, ...(step === "handOut" ? { handedOutAt: new Date() } : {}), ...(step === "return" ? { returnedAt: new Date() } : {}), ...(step === "cancel" ? { cancelReason: reason } : {}) },
      });
      if (n.count !== 1) throw new Error("This booking changed -- reload the page.");
      // Handing over adds the vehicle to the job's handover rows, ready for odometer and fuel.
      if (step === "handOut" && !(await tx.jobLine.count({ where: { jobId: b.jobId, kind: "VEHICLE", reference: plate } }))) {
        const last = await tx.jobLine.findFirst({ where: { jobId: b.jobId, kind: "VEHICLE" }, orderBy: { position: "desc" }, select: { position: true } });
        await tx.jobLine.create({ data: { jobId: b.jobId, kind: "VEHICLE", position: (last?.position ?? -1) + 1, reference: plate, data: { registration: plate }, createdById: user.id } });
      }
      await audit(tx, user, {
        action: step === "handOut" ? "VEHICLE_HANDED_OVER" : step === "return" ? "VEHICLE_RETURNED" : "VEHICLE_BOOKING_CANCELLED",
        module: "Fleet",
        entityType: "VehicleBooking",
        entityId: id,
        reference: b.job.jobNumber,
        jobId: b.jobId,
        message: `${plate} ${step === "handOut" ? "handed over" : step === "return" ? "returned" : `booking cancelled: ${reason}`} (${b.job.jobNumber}).`,
      });
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't save." };
  }
  refresh(b.jobId);
  return ok;
}

export async function handOutVehicleAction(bookingId: string): Promise<State> {
  const b = await loadBooking(bookingId);
  const user = await requireJobAccess(b.jobId, "jobs.manage");
  return moveBooking(user, bookingId, "handOut");
}

export async function returnVehicleAction(bookingId: string): Promise<State> {
  const b = await loadBooking(bookingId);
  const user = await requireJobAccess(b.jobId, "jobs.manage");
  return moveBooking(user, bookingId, "return");
}

export async function cancelBookingAction(bookingId: string, _prev: State, fd: FormData): Promise<State> {
  const b = await loadBooking(bookingId);
  const user = await requireJobAccess(b.jobId, "jobs.manage");
  const reason = text(fd, "reason", 300);
  if (reason.length < 3) return { error: "Give the reason for cancelling." };
  return moveBooking(user, bookingId, "cancel", reason);
}

// ---------------------------------------------------------------------------
// Extensions
// ---------------------------------------------------------------------------

export async function requestExtensionAction(bookingId: string, _prev: State, fd: FormData): Promise<State> {
  const b = await loadBooking(bookingId);
  const user = await requireJobAccess(b.jobId, "jobs.manage");
  if (b.status !== "BOOKED" && b.status !== "OUT") return { error: "Only a booked or handed-over vehicle can be extended." };
  const newEnd = orderMoment(text(fd, "newEndsAt", 16));
  if (!newEnd || newEnd <= b.endsAt) return { error: "The new return must be after the current one." };
  const reason = text(fd, "reason", 500);
  if (reason.length < 3) return { error: "Give the reason for the extension." };
  if (await prisma.rentalExtension.count({ where: { bookingId, status: "PENDING" } })) return { error: "An extension is already waiting for approval." };
  await prisma.$transaction(async (tx) => {
    const e = await tx.rentalExtension.create({ data: { bookingId, newEndsAt: newEnd, reason, requestedById: user.id } });
    await audit(tx, user, { action: "RENTAL_EXTENSION_REQUESTED", module: "Fleet", entityType: "RentalExtension", entityId: e.id, reference: b.job.jobNumber, jobId: b.jobId, message: `${b.vehicle.plate} on ${b.job.jobNumber}: extension to ${newEnd.toISOString().slice(0, 16).replace("T", " ")} requested -- ${reason}.` });
    await notify(tx, (await usersWithPermission("jobs.supervise", tx)).filter((u) => u !== user.id), b.jobId, `${b.job.jobNumber}: extension of ${b.vehicle.plate} to approve.`);
  });
  refresh(b.jobId);
  return ok;
}

export async function decideExtensionAction(extensionId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("jobs.supervise");
  const ext = await prisma.rentalExtension.findUniqueOrThrow({ where: { id: extensionId }, include: { booking: { include: { vehicle: true, job: { select: { id: true, jobNumber: true, details: true } } } } } });
  if (ext.status !== "PENDING") return { error: "This extension was already decided." };
  const self = makerCheckerError(user.id, ext.requestedById, "approve");
  if (self) return { error: self };
  const decision = text(fd, "decision", 10);
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const note = text(fd, "note", 500);
  if (decision === "reject" && note.length < 3) return { error: "Give the reason for rejecting." };
  const b = ext.booking;
  try {
    await prisma.$transaction(async (tx) => {
      if (decision === "approve") {
        if (b.status !== "BOOKED" && b.status !== "OUT") throw new Error("The booking is no longer active.");
        await lockVehicle(tx, b.vehicleId);
        const others = await tx.vehicleBooking.findMany({ where: { vehicleId: b.vehicleId, id: { not: b.id } }, include: { job: { select: { jobNumber: true } } } });
        const c = clash(others, b.endsAt, ext.newEndsAt);
        if (c) throw new Error(`${b.vehicle.plate} is booked on ${c.job.jobNumber} from ${c.startsAt.toISOString().slice(0, 16).replace("T", " ")} -- it can't be extended past then.`);
        await tx.vehicleBooking.update({ where: { id: b.id }, data: { endsAt: ext.newEndsAt } });
        // The rental's return date on the job follows.
        const d = detailsOf(b.job.details);
        await tx.job.update({ where: { id: b.jobId }, data: { details: { ...d, returnAt: ext.newEndsAt.toISOString().slice(0, 16) } as Prisma.InputJsonValue } });
      }
      const n = await tx.rentalExtension.updateMany({ where: { id: extensionId, status: "PENDING" }, data: { status: decision === "approve" ? "APPROVED" : "REJECTED", decidedById: user.id, decidedAt: new Date(), decisionNote: note || null } });
      if (n.count !== 1) throw new Error("This extension was already decided.");
      await audit(tx, user, {
        action: decision === "approve" ? "RENTAL_EXTENSION_APPROVED" : "RENTAL_EXTENSION_REJECTED",
        module: "Fleet",
        entityType: "RentalExtension",
        entityId: extensionId,
        reference: b.job.jobNumber,
        jobId: b.jobId,
        message: `${b.vehicle.plate} on ${b.job.jobNumber}: extension to ${ext.newEndsAt.toISOString().slice(0, 16).replace("T", " ")} ${decision === "approve" ? "approved" : `rejected: ${note}`}.`,
        before: { endsAt: b.endsAt.toISOString() },
        after: { endsAt: decision === "approve" ? ext.newEndsAt.toISOString() : b.endsAt.toISOString() },
      });
      await notify(tx, [ext.requestedById], b.jobId, `${b.job.jobNumber}: extension of ${b.vehicle.plate} ${decision === "approve" ? "approved" : `rejected: ${note}`}.`);
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't save." };
  }
  refresh(b.jobId);
  return ok;
}
