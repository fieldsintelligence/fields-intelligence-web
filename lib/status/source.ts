// Status reads go through this interface. A later v3 port replaces the adapter only.
export type StatusSource = {
  readMonitors(apiKey: string, now: Date): Promise<unknown>;
};
