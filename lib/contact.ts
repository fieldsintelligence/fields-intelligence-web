export type ContactPayload = {
  name: string;
  email: string;
  organization: string;
  role: string;
  message: string;
  website?: string;
};

export type ContactErrors = Partial<Record<keyof ContactPayload, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function trimmedString(value: unknown): string | null {
  return typeof value === "string" ? value.trim() : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseContactPayload(input: unknown): ContactPayload | null {
  if (!isRecord(input)) return null;

  const name = input.name === undefined ? "" : trimmedString(input.name);
  const email = input.email === undefined ? "" : trimmedString(input.email);
  const organization = input.organization === undefined ? "" : trimmedString(input.organization);
  const message = input.message === undefined ? "" : trimmedString(input.message);
  const role = input.role === undefined ? "" : trimmedString(input.role);
  const website = input.website === undefined ? "" : trimmedString(input.website);

  if (
    name === null ||
    email === null ||
    organization === null ||
    message === null ||
    role === null ||
    website === null
  ) {
    return null;
  }

  return { name, email, organization, role, message, website };
}

export function validateContact(input: unknown): ContactErrors {
  const errors: ContactErrors = {};
  const payload = parseContactPayload(input);
  if (!payload) {
    errors.name = "Please include your name.";
    errors.email = "Use a valid work email.";
    errors.organization = "Which organization?";
    errors.message = "Add a bit more context (at least a couple of sentences).";
    return errors;
  }

  if (payload.name.length < 2) errors.name = "Please include your name.";
  if (!EMAIL.test(payload.email)) errors.email = "Use a valid work email.";
  if (payload.organization.length < 2) errors.organization = "Which organization?";
  if (payload.message.length < 20) {
    errors.message = "Add a bit more context (at least a couple of sentences).";
  }
  if (payload.message.length > 4000) errors.message = "Please keep this under 4,000 characters.";

  return errors;
}

export const roleOptions = [
  { value: "", label: "Role (optional)" },
  { value: "executive", label: "Executive" },
  { value: "credit", label: "Credit / credit admin" },
  { value: "audit", label: "Audit / review" },
  { value: "lending", label: "Lending / loan operations" },
  { value: "other", label: "Other" },
] as const;
