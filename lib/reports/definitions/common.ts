import { z } from "zod";

export const CHANNELS = ["POS", "ONLINE_WEB", "ONLINE_MOBILE"] as const;

export const channelFilterDef = {
  key: "channel",
  label: "Channel",
  type: "select" as const,
  options: [
    { value: "", label: "All channels" },
    { value: "POS", label: "POS (counter)" },
    { value: "ONLINE_WEB", label: "Online – web" },
    { value: "ONLINE_MOBILE", label: "Online – mobile app" },
  ],
};

/** Empty string from the query string means "no filter". */
export const channelSchema = z.object({
  channel: z.preprocess((v) => (v === "" ? undefined : v), z.enum(CHANNELS).optional()),
});

export type ChannelParams = z.infer<typeof channelSchema>;
