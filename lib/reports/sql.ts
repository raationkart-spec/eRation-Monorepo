import { Prisma } from "@prisma/client";

/** Order/Payment timestamps are `timestamp` columns holding UTC. Pass bounds as text cast to timestamp so the driver/session TZ never interferes. */
export const ts = (d: Date) => Prisma.sql`${d.toISOString().replace("Z", "")}::timestamp`;

/** Convert a UTC `timestamp` column into IST wall-clock time. */
export const istCol = (col: string) =>
  Prisma.sql`((${Prisma.raw(col)} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')`;

export const channelFilter = (channel?: string) =>
  channel ? Prisma.sql`AND o.channel = ${channel}::"OrderChannel"` : Prisma.empty;
